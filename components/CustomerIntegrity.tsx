"use client";
import { useState } from "react";
import { apiFetch } from "@/lib/apiClient";
import type { CustomerDuplicateCandidate } from "@/lib/customerDuplicates";

type Language = "de" | "sv" | "en";
const copy = (language: Language, de: string, sv: string, en: string) => language === "sv" ? sv : language === "en" ? en : de;

export function CustomerDuplicateDialog({ language, candidates, pending, onOpen, onContinue, onCancel }: {
  language: Language; candidates: CustomerDuplicateCandidate[]; pending?: boolean;
  onOpen: (id: string) => void; onContinue: () => void; onCancel: () => void;
}) {
  const t = (de: string, sv: string, en: string) => copy(language, de, sv, en);
  return <div className="modal-backdrop">
    <section className="modal" role="dialog" aria-modal="true" aria-labelledby="customer-duplicate-title">
      <header><h2 id="customer-duplicate-title">{t("Mögliche Kundendublette", "Möjlig kunddubblett", "Possible duplicate customer")}</h2></header>
      <p>{t("Ein ähnlicher Kunde ist bereits vorhanden. Bitte prüfe die folgenden Datensätze.", "En liknande kund finns redan. Kontrollera följande poster.", "A similar customer already exists. Review the following records.")}</p>
      <div className="table-list">{candidates.map(candidate => <div key={candidate.id} className="row-actions">
        <span>{candidate.company || candidate.name} · {candidate.personalNumber || "—"} {candidate.archived ? t("(archiviert)", "(arkiverad)", "(archived)") : ""}</span>
        <button className="ghost-button" type="button" onClick={() => onOpen(candidate.id)}>{t("Bestehenden Kunden öffnen", "Öppna befintlig kund", "Open existing customer")}</button>
      </div>)}</div>
      {pending && <p>{t("Der lokale Entwurf bleibt erhalten, auch wenn du die Prüfung schließt.", "Det lokala utkastet sparas när granskningen stängs.", "The local draft is retained if you close this review.")}</p>}
      <div className="modal-actions">
        <button className="ghost-button" type="button" onClick={onCancel}>{pending ? t("Später prüfen", "Granska senare", "Review later") : t("Abbrechen", "Avbryt", "Cancel")}</button>
        <button className="primary-button" type="button" disabled={!candidates.length} onClick={onContinue}>{t("Trotzdem neuen Kunden anlegen", "Skapa ny kund ändå", "Create new customer anyway")}</button>
      </div>
    </section>
  </div>;
}

type MergePreview = { sourceId: string; targetId: string; sourceRevision: number; targetRevision: number; counts: Record<string, number>; blockers: string[] };
type NumberAudit = { number: string; count: number; customers: CustomerDuplicateCandidate[] };
async function customerAction(body: Record<string, unknown>) {
  const response = await apiFetch("/api/customer-integrity", { method: "POST", cache: "no-store",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "CUSTOMER_INTEGRITY_FAILED");
  return data.result;
}

export function CustomerMergePanel({ customers, language, onMerged }: {
  customers: CustomerDuplicateCandidate[]; language: Language; onMerged: () => Promise<void>;
}) {
  const t = (de: string, sv: string, en: string) => copy(language, de, sv, en);
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState("");
  const [target, setTarget] = useState("");
  const [preview, setPreview] = useState<MergePreview | null>(null);
  const [audit, setAudit] = useState<NumberAudit[] | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [renumber, setRenumber] = useState<CustomerDuplicateCandidate | null>(null);
  const [notice, setNotice] = useState("");
  const reset = () => { setRenumber(null); setPreview(null); setConfirmed(false); setNotice(""); };
  const run = async (action: "audit" | "preview" | "merge") => {
    setBusy(true); setNotice("");
    try {
      if (action === "audit") setAudit(await customerAction({ action }));
      if (action === "preview") { setConfirmed(false); setPreview(await customerAction({ action, sourceId: source, targetId: target })); }
      if (action === "merge") {
        await customerAction({ action, sourceId: source, targetId: target, preview, confirm: confirmed });
        setPreview(null); setConfirmed(false); setSource(""); setTarget(""); setAudit(null);
        setNotice(t("Zusammenführung gespeichert. Daten werden aktualisiert.", "Sammanslagning sparad. Data uppdateras.", "Merge saved. Refreshing records."));
        try { await onMerged(); } catch { setNotice(t("Zusammenführung gespeichert. Bitte Daten aktualisieren.", "Sammanslagning sparad. Uppdatera data.", "Merge saved. Please refresh.")); }
      }
    } catch (error) { setNotice(error instanceof Error ? error.message : "CUSTOMER_INTEGRITY_FAILED"); }
    finally { setBusy(false); }
  };
  const repairNumber = async () => {
    if (!renumber || renumber.revision === undefined) return;
    setBusy(true); setNotice("");
    try {
      const result = await customerAction({ action: "renumber", customerId: renumber.id, revision: renumber.revision, confirm: true });
      setRenumber(null); setAudit(null); setPreview(null); setConfirmed(false);
      setNotice(t("Neue Kundennummer: ", "Nytt kundnummer: ", "New customer number: ") + result.number);
      await onMerged();
    } catch (error) { setNotice(error instanceof Error ? error.message : "CUSTOMER_INTEGRITY_FAILED"); }
    finally { setBusy(false); }
  };
  const label = (customer: CustomerDuplicateCandidate) => `${customer.company || customer.name} · ${customer.personalNumber || "—"}`;
  const countLabels: Record<string, [string,string,string]> = {
    homecare_objects: ["Objekte","Objekt","Objects"], homecare_jobs: ["Aufträge","Uppdrag","Jobs"],
    homecare_reports: ["Berichte","Rapporter","Reports"], homecare_billing_items: ["Abrechnungen","Fakturor","Invoices"],
    homecare_portal_messages: ["Nachrichten","Meddelanden","Messages"], homecare_customer_contacts: ["Ansprechpartner","Kontakter","Contacts"],
    homecare_customer_service_conditions: ["Kundenkonditionen","Kundvillkor","Customer conditions"],
    homecare_inventory_movements: ["Lagerhistorie","Lagerhistorik","Stock history"], homecare_portal_access: ["Portalzuordnungen","Portalåtkomst","Portal links"], homecare_media: ["Dateien","Filer","Files"],
  };
  return <div>
    <button className="ghost-button customer-overview-action" type="button" onClick={() => setOpen(!open)}>{t("Kundendubletten prüfen", "Kontrollera kunddubbletter", "Review customer duplicates")}</button>
    {open && <div className="modal-backdrop"><section className="modal" role="dialog" aria-modal="true" aria-labelledby="customer-merge-title">
      <header><h2 id="customer-merge-title">{t("Kundendubletten prüfen", "Kontrollera kunddubbletter", "Review duplicates")}</h2></header>
      <button className="ghost-button" disabled={busy} type="button" onClick={() => void run("audit")}>{t("Doppelte Kundennummern suchen", "Sök dubbla kundnummer", "Find duplicate customer numbers")}</button>
      {audit && <div>{audit.length ? audit.map(row => <div key={row.number}><strong>{row.number} · {row.count}</strong> {row.customers.map(customer => <div key={customer.id}>{label(customer)} <button type="button" className="ghost-button" disabled={busy || customer.revision === undefined} onClick={() => setRenumber(customer)}>{t("Andere Nummer vergeben", "Tilldela nytt nummer", "Assign another number")}</button></div>)}</div>) : <p>{t("Keine doppelten Kundennummern gefunden.", "Inga dubbla kundnummer.", "No duplicate numbers found.")}</p>}</div>}
      {renumber && <div>
        <p>{t("Nur für zwei tatsächlich verschiedene Kunden: ", "Endast för två olika kunder: ", "Only for two genuinely distinct customers: ")}{label(renumber)}</p>
        <p>{t("Neue Nummer serverseitig vergeben. Alte Nummer bleibt im Änderungsnachweis. Ausgestellte Rechnungen blockieren die Änderung.", "Nytt nummer tilldelas av servern. Det gamla numret sparas i ändringshistoriken. Utfärdade fakturor blockerar ändringen.", "The server assigns a new number and preserves the old number in the audit record. Issued invoices block the change.")}</p>
        <button type="button" className="ghost-button" disabled={busy} onClick={() => setRenumber(null)}>{t("Abbrechen", "Avbryt", "Cancel")}</button>
        <button type="button" className="primary-button" disabled={busy} onClick={() => void repairNumber()}>{t("Neue Nummer bestätigen", "Bekräfta nytt nummer", "Confirm new number")}</button>
      </div>}
      <label>{t("Kunde, der archiviert wird", "Kund som arkiveras", "Customer to archive")}
        <select value={source} disabled={busy} onChange={event => { setSource(event.target.value); reset(); }}><option value="">—</option>{customers.filter(c => c.id !== target).map(c => <option key={c.id} value={c.id}>{label(c)}</option>)}</select></label>
      <label>{t("Kunde, der erhalten bleibt", "Kund som behålls", "Customer to keep")}
        <select value={target} disabled={busy} onChange={event => { setTarget(event.target.value); reset(); }}><option value="">—</option>{customers.filter(c => c.id !== source).map(c => <option key={c.id} value={c.id}>{label(c)}</option>)}</select></label>
      <button className="primary-button" type="button" disabled={busy || !source || !target || source === target} onClick={() => void run("preview")}>{t("Auswirkungen prüfen", "Förhandsgranska", "Preview impact")}</button>
      {preview && <div>
        <p>{t("Die Stammdaten des Zielkunden bleiben führend. Der Quellkunde bleibt als Archivdatensatz erhalten.", "Målkundens uppgifter behålls. Källkunden sparas som arkivpost.", "The target customer's master data stays authoritative. The source is retained as an archived record.")}</p>
        <ul>{Object.entries(preview.counts).map(([key,value]) => <li key={key}>{countLabels[key] ? t(...countLabels[key]) : key}: {value}</li>)}</ul>
        {preview.blockers.length > 0 ? <ul role="alert">{preview.blockers.map(blocker => <li key={blocker}>{blocker}</li>)}</ul> :
        <label><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />{t("Ich bestätige die Zusammenführung dieser beiden Kunden.", "Jag bekräftar sammanslagningen.", "I confirm merging these two customers.")}</label>}
      </div>}
      {notice && <p role="status">{notice}</p>}
      <div className="modal-actions"><button className="ghost-button" disabled={busy} type="button" onClick={() => { setOpen(false); reset(); }}>{t("Schließen", "Stäng", "Close")}</button>
      <button className="primary-button" disabled={busy || !preview || !!preview.blockers.length || !confirmed} type="button" onClick={() => void run("merge")}>{t("Kunden zusammenführen", "Slå samman kunder", "Merge customers")}</button></div>
    </section></div>}
  </div>;
}
