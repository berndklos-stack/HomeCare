import { NextResponse } from "next/server";
import { membershipAllows } from "@/lib/authModel";
import { isAuthError, requireApiAuth } from "@/lib/server/apiAuth";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const auth = await requireApiAuth(request, "customers.manage");
  if (isAuthError(auth)) return auth;
  const body = await request.json().catch(() => null);
  if (!body || !["audit", "preview", "merge", "renumber"].includes(body.action)) return NextResponse.json({ error: "INVALID_CUSTOMER_ACTION" }, { status: 400 });
  if (body.action !== "audit" && !membershipAllows(auth.membership, "tenant.admin")) return NextResponse.json({ error: "PERMISSION_DENIED" }, { status: 403 });
  if (["preview", "merge"].includes(body.action) && (typeof body.sourceId !== "string" || typeof body.targetId !== "string" || !body.sourceId || !body.targetId || body.sourceId === body.targetId)) {
    return NextResponse.json({ error: "INVALID_CUSTOMER_PAIR" }, { status: 400 });
  }
  if (body.action === "merge" && (!body.preview || body.confirm !== true)) return NextResponse.json({ error: "MERGE_REVIEW_REQUIRED" }, { status: 400 });
  if (body.action === "renumber" && (typeof body.customerId !== "string" || !body.customerId || !Number.isSafeInteger(body.revision) || body.confirm !== true)) return NextResponse.json({ error: "CUSTOMER_NUMBER_REVIEW_REQUIRED" }, { status: 400 });
  const params = { p_tenant: auth.tenantId, p_source: body.sourceId, p_target: body.targetId };
  const { data, error } = body.action === "audit"
    ? await auth.serviceClient.rpc("homecare_customer_number_audit", { p_tenant: auth.tenantId })
    : body.action === "renumber"
    ? await auth.serviceClient.rpc("homecare_reassign_duplicate_number", { p_tenant: auth.tenantId, p_customer: body.customerId, p_revision: body.revision, p_actor: auth.user.id })
    : body.action === "preview"
    ? await auth.serviceClient.rpc("homecare_customer_merge_preview", params)
    : await auth.serviceClient.rpc("homecare_merge_customers", { ...params, p_actor: auth.user.id, p_preview: body.preview });
  if (error) return NextResponse.json({ error: ["P0002", "23514", "22023"].includes(error.code) ? error.message : "CUSTOMER_INTEGRITY_FAILED" }, { status: 409 });
  return NextResponse.json({ result: data }, { headers: { "Cache-Control": "private, no-store" } });
}
