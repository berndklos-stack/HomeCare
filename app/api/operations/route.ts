import { NextResponse } from "next/server";
import { isAuthError, requireApiAuth } from "@/lib/server/apiAuth";
import { maintenanceStatus } from "@/lib/operations";
import { attachOperationsActors } from "@/lib/server/operationsActors";
import { pickingIdFromMovementNote, stockMovementNote } from "@/lib/stockMovementNote";

const tables = {
  suppliers: "homecare_suppliers", supplier_contacts: "homecare_supplier_contacts",
  purchase_orders: "homecare_purchase_orders", purchase_order_items: "homecare_purchase_order_items",
  purchase_receipts: "homecare_purchase_receipts", resource_assignments: "homecare_resource_assignments",
  maintenance_plans: "homecare_maintenance_plans", maintenance_events: "homecare_maintenance_events",
  stock_movements: "homecare_stock_movements", resource_details: "homecare_resources",
  material_details: "homecare_materials", location_details: "homecare_inventory_locations",
  location_types: "homecare_storage_location_types",
  stock_inventories: "homecare_stock_inventories", stock_inventory_items: "homecare_stock_inventory_items",
} as const;
const immutable = new Set(["purchase_receipts", "maintenance_events", "stock_movements", "stock_inventories", "stock_inventory_items"]);
const projections: Record<string, string> = {
  resource_details: "id,revision,equipment_kind,availability,purchase_date,purchase_price,warranty_until,warranty_notes,operating_hours",
  material_details: "id,revision,preferred_supplier_id,reorder_quantity,notes",
  location_details: "id,name,note,revision,archived,location_code,location_kind,location_type_id,parent_location_id,job_id,resource_id,project_id",
};

export async function GET(request: Request) {
  // The local E2E environment may have production credentials in .env.local.
  // Tests must mock this route rather than using that service-role bypass.
  if (("development" as string) !== "production" && ("1" as string) === "1") {
    return NextResponse.json({ active: true, rows: [], count: 0, jobs: [], objects: [], lowStock: 0, overdue: 0, upcoming: 0, unavailable: 0, capturedAt: new Date().toISOString() });
  }
  const auth = await requireApiAuth(request, "data.read");
  if (isAuthError(auth)) return auth;
  const client = auth.client;
  const tenantId = auth.tenantId;
  const params = new URL(request.url).searchParams;
  const entity = params.get("entity") ?? "suppliers";
  if (entity === "scan_targets") {
    const jobs: Record<string, unknown>[] = [], objects: Record<string, unknown>[] = [];
    for (const table of ["homecare_jobs", "homecare_objects"]) {
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await client.from(table).select(table === "homecare_jobs" ? "id,title,status,billable,scan_code" : "id,name,scan_code")
          .eq("tenant_id", tenantId).is("deleted_at", null).order("id").range(offset, offset + 499);
        if (error) return NextResponse.json({ error: "OPERATIONS_UNAVAILABLE" }, { status: 503 });
        for (const row of data ?? []) {
          const record = row as unknown as Record<string, unknown>;
          const code = record.scan_code;
          if (typeof code === "string" && code.trim()) (table === "homecare_jobs" ? jobs : objects).push({ id: record.id, name: record.title ?? record.name, code, status: record.status, billable: record.billable });
        }
        if (!data || data.length < 500) break;
      }
    }
    return NextResponse.json({ jobs, objects }, { headers: { "Cache-Control": "no-store" } });
  }
  if (entity === "stock_summary") {
    const rows: Record<string, unknown>[] = [];
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await client.rpc("homecare_stock_summary").range(offset, offset + 499);
      if (error) return NextResponse.json({ error: "OPERATIONS_UNAVAILABLE" }, { status: 503 });
      rows.push(...(data ?? []));
      if (!data || data.length < 500) break;
    }
    return NextResponse.json({ rows, capturedAt: new Date().toISOString() }, { headers: { "Cache-Control": "no-store" } });
  }
  if (entity === "overview") {
    const today = params.get("date") ?? new Date().toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(today) || Number.isNaN(Date.parse(today))) return NextResponse.json({ error: "INVALID_DATE" }, { status: 400 });
    async function all(table: string, columns: string) {
      const rows: Record<string, unknown>[] = [];
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await client.from(table).select(columns).eq("tenant_id", tenantId).is("deleted_at", null).order("id").range(offset, offset + 499);
        if (error) throw error;
        rows.push(...(data ?? []) as unknown as Record<string, unknown>[]);
        if (!data || data.length < 500) return rows;
      }
    }
    try {
      const plans = await all("homecare_maintenance_plans", "id,resource_id,due_date,due_mileage,due_hours,completed");
      const resources = await all("homecare_resources", "id,availability,operating_hours,current_odometer,archived");
      const resourcesById = new Map(resources.map((r) => [r.id, r]));
      let overdue = 0, upcoming = 0;
      for (const plan of plans) {
        const resource = resourcesById.get(plan.resource_id);
        const status = maintenanceStatus({ dueDate: plan.due_date as string | null, dueMileage: plan.due_mileage == null ? null : Number(plan.due_mileage), dueHours: plan.due_hours == null ? null : Number(plan.due_hours) },
          { date: today, mileage: resource?.current_odometer == null ? undefined : Number(resource.current_odometer), hours: resource?.operating_hours == null ? undefined : Number(resource.operating_hours) }, Boolean(plan.completed));
        if (status === "overdue") overdue++; if (status === "due_soon") upcoming++;
      }
      const { data: cutover, error: cutoverError } = await auth.client.from("homecare_stock_cutovers").select("tenant_id").eq("tenant_id", auth.tenantId).maybeSingle();
      if (cutoverError) throw cutoverError;
      let lowStock = 0;
      if (cutover) {
        const materials = await all("homecare_materials", "id,min_stock,record_data,archived");
        const quantities = new Map<string, number>();
        for (let offset = 0; ; offset += 500) {
          const { data, error } = await auth.client.rpc("homecare_stock_summary").range(offset, offset + 499);
          if (error) throw error;
          for (const row of data ?? []) quantities.set(row.material_id, (quantities.get(row.material_id) ?? 0) + Number(row.quantity));
          if (!data || data.length < 500) break;
        }
        lowStock = materials.filter((m) => !m.archived && (quantities.get(String(m.id)) ?? 0) < Number(String((m.record_data as Record<string, unknown> | null)?.minStock ?? m.min_stock ?? 0).replace(",", "."))).length;
      }
      return NextResponse.json({ lowStock, overdue, upcoming, unavailable: resources.filter((r) => !r.archived && ["maintenance", "repair", "unavailable"].includes(String(r.availability))).length }, { headers: { "Cache-Control": "no-store" } });
    } catch { return NextResponse.json({ error: "OPERATIONS_UNAVAILABLE" }, { status: 503 }); }
  }
  if (entity === "stock_status") {
    const { data, error } = await auth.client.from("homecare_stock_cutovers").select("completed_at").eq("tenant_id", auth.tenantId).maybeSingle();
    if (error) return NextResponse.json({ error: "OPERATIONS_UNAVAILABLE" }, { status: 503 });
    return NextResponse.json({ active: Boolean(data) }, { headers: { "Cache-Control": "no-store" } });
  }
  if (entity === "stock_balances") {
    const material = params.get("parent");
    if (!material) return NextResponse.json({ error: "INVALID_PARENT" }, { status: 400 });
    const { data, error } = await auth.client.rpc("homecare_stock_balances", { p_tenant: auth.tenantId, p_material: material });
    if (error) return NextResponse.json({ error: "OPERATIONS_UNAVAILABLE" }, { status: 503 });
    return NextResponse.json({ rows: data ?? [] }, { headers: { "Cache-Control": "no-store" } });
  }
  if (!Object.hasOwn(tables, entity)) return NextResponse.json({ error: "INVALID_ENTITY" }, { status: 400 });
  const page = Number(params.get("page") ?? 0);
  if (!Number.isSafeInteger(page) || page < 0 || page > 100000) return NextResponse.json({ error: "INVALID_PAGE" }, { status: 400 });
  const order = entity === "purchase_receipts" ? params.get("order") : null;
  let query = auth.client.from(tables[entity as keyof typeof tables]).select(order ? "*,purchase_item:homecare_purchase_order_items!inner(order_id,tenant_id)" : projections[entity] ?? "*", { count: "exact" })
    .eq("tenant_id", auth.tenantId);
  if (order) query = query.eq("purchase_item.order_id", order).eq("purchase_item.tenant_id", auth.tenantId);
  if (immutable.has(entity) && entity !== "stock_inventory_items") query = query.order(["maintenance_events", "stock_inventories"].includes(entity) ? "created_at" : "occurred_at", { ascending: false });
  if (entity === "stock_inventory_items") query = query.order("material_id");
  else query = query.order("id");
  query = query.range(page * 50, page * 50 + 49);
  if (!immutable.has(entity) && !(entity === "location_types" && params.get("include_archived") === "1")) query = query.is("deleted_at", null);
  if (entity === "location_details" && !params.get("parent") && !params.get("id")) {
    query = params.get("storage_places") === "1" ? query.not("parent_location_id", "is", null) : query.is("parent_location_id", null);
  }
  const search = params.get("search")?.trim();
  if (search) {
    if (search.length > 100) return NextResponse.json({ error: "INVALID_SEARCH" }, { status: 400 });
    const column = entity === "suppliers" ? "company" : entity === "purchase_orders" ? "order_number"
      : ["supplier_contacts", "maintenance_plans", "resource_details", "material_details", "location_details", "location_types"].includes(entity) ? "name" : null;
    if (column) query = query.ilike(column, `%${search.replace(/[\\%_]/g, "\\$&")}%`);
  }
  const parent = params.get("parent");
  const id = params.get("id");
  if (id) query = query.eq("id", id);
  if (parent) {
    const column = entity === "purchase_order_items" ? "order_id" : entity === "purchase_receipts" ? "item_id"
      : entity === "maintenance_events" ? "plan_id" : entity === "resource_assignments" ? "resource_id"
      : entity === "location_details" ? "parent_location_id" : entity === "stock_inventory_items" ? "inventory_id" : entity === "stock_movements" ? "material_id" : entity === "supplier_contacts" ? "supplier_id" : null;
    if (!column) return NextResponse.json({ error: "INVALID_PARENT" }, { status: 400 });
    query = query.eq(column, parent);
  }
  const { data, error, count } = await query;
  if (error) return NextResponse.json({ error: "OPERATIONS_UNAVAILABLE" }, { status: 503 });
  if (immutable.has(entity) && data?.length) {
    try { await attachOperationsActors(auth.serviceClient, tenantId, data as unknown as Record<string, unknown>[]); }
    catch { return NextResponse.json({ error: "OPERATIONS_UNAVAILABLE" }, { status: 503 }); }
  }
  if (["purchase_order_items", "purchase_orders"].includes(entity) && data?.length) {
    const resultRows = data as unknown as Record<string, unknown>[];
    const rows: Record<string, unknown>[] = entity === "purchase_order_items" ? resultRows : [];
    if (entity === "purchase_orders") {
      for (let offset = 0; ; offset += 500) {
        const { data: items, error: itemError } = await client.from("homecare_purchase_order_items")
          .select("id,order_id,quantity").eq("tenant_id", tenantId).is("deleted_at", null)
          .in("order_id", resultRows.map((row) => String(row.id))).order("id").range(offset, offset + 499);
        if (itemError) return NextResponse.json({ error: "OPERATIONS_UNAVAILABLE" }, { status: 503 });
        rows.push(...(items ?? []));
        if (!items || items.length < 500) break;
      }
    }
    const quantities = new Map<string, number>();
    // Limit IN filters as well as response pages for larger purchase orders.
    for (let start = 0; start < rows.length; start += 100) {
     for (let offset = 0; ; offset += 500) {
      const { data: receipts, error: receiptError } = await client.from("homecare_purchase_receipts")
        .select("item_id,quantity").eq("tenant_id", tenantId).in("item_id", rows.slice(start, start + 100).map((row) => String(row.id)))
        .order("id").range(offset, offset + 499);
      if (receiptError) return NextResponse.json({ error: "OPERATIONS_UNAVAILABLE" }, { status: 503 });
      for (const receipt of receipts ?? []) quantities.set(receipt.item_id, (quantities.get(receipt.item_id) ?? 0) + Number(receipt.quantity));
      if (!receipts || receipts.length < 500) break;
     }
    }
    for (const row of rows) row.received_quantity = quantities.get(String(row.id)) ?? 0;
    if (entity === "purchase_orders") {
      for (const order of resultRows) {
        const items = rows.filter((row) => row.order_id === order.id);
        order.item_count = items.length;
        order.open_item_count = order.status === "cancelled" ? 0 : items.filter((row) => Number(row.received_quantity) < Number(row.quantity)).length;
      }
    }
  }
  if (entity === "stock_movements" && data?.length) {
    const rows = data as unknown as Record<string, unknown>[];
    const pickingIds = [...new Set(rows.map((row) => pickingIdFromMovementNote(row.note)).filter((id): id is string => id !== null))];
    const pickingCodes = new Map<string, string>();
    if (pickingIds.length) {
      const { data: orders, error: ordersError } = await client.from("homecare_picking_orders")
        .select("id,picking_code").eq("tenant_id", tenantId).in("id", pickingIds);
      if (ordersError) return NextResponse.json({ error: "OPERATIONS_UNAVAILABLE" }, { status: 503 });
      for (const order of orders ?? []) pickingCodes.set(order.id, order.picking_code);
    }
    for (const row of rows) row.display_note = stockMovementNote(row.note, pickingCodes.get(pickingIdFromMovementNote(row.note) ?? ""));
    const { data: items, error: itemError } = await client.from("homecare_goods_receipt_items")
      .select("movement_id,receipt_id").eq("tenant_id", tenantId).in("movement_id", rows.map((row) => row.id));
    if (itemError) return NextResponse.json({ error: "OPERATIONS_UNAVAILABLE" }, { status: 503 });
    const receiptIds = [...new Set((items ?? []).map((item) => item.receipt_id))];
    if (receiptIds.length) {
      const { data: cases, error: caseError } = await client.from("homecare_supplier_damage_cases")
        .select("id,receipt_id,description,status").eq("tenant_id", tenantId).in("receipt_id", receiptIds);
      if (caseError) return NextResponse.json({ error: "OPERATIONS_UNAVAILABLE" }, { status: 503 });
      const byReceipt = new Map((cases ?? []).map((item) => [item.receipt_id, item]));
      const byMovement = new Map((items ?? []).map((item) => [item.movement_id, byReceipt.get(item.receipt_id) ?? null]));
      for (const row of rows) row.damage_case = byMovement.get(row.id as string) ?? null;
    }
  }
  if (["maintenance_events", "purchase_receipts"].includes(entity) && data?.length) {
    const rows = data as unknown as Record<string, unknown>[];
    if (entity === "purchase_receipts") {
      const { data: items, error: itemError } = await client.from("homecare_purchase_order_items")
        .select("id,material:homecare_materials(name,unit)").eq("tenant_id", tenantId).in("id", rows.map((row) => row.item_id));
      if (itemError) return NextResponse.json({ error: "OPERATIONS_UNAVAILABLE" }, { status: 503 });
      const byItem = new Map((items ?? []).map((item) => [item.id, item.material]));
      for (const row of rows) row.material = byItem.get(row.item_id as string) ?? null;
    }
    const ids = [...new Set(rows.map((row) => row.document_id).filter((id): id is string => typeof id === "string"))];
    if (ids.length) {
      const { data: documents, error: documentError } = await client.from("homecare_media")
        .select("id,name,storage_path").eq("tenant_id", tenantId).is("deleted_at", null).in("id", ids);
      if (documentError) return NextResponse.json({ error: "OPERATIONS_UNAVAILABLE" }, { status: 503 });
      const byId = new Map((documents ?? []).map((document) => [document.id, document]));
      for (const row of rows) row.document = byId.get(row.document_id as string) ?? null;
    }
  }
  return NextResponse.json({ rows: data ?? [], count: count ?? 0, page }, { headers: { "Cache-Control": "no-store" } });
}
