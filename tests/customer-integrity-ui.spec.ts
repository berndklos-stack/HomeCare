import { expect, test } from "@playwright/test";
import { openSection } from "./helpers/navigation";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("kolaretorp-updated-at", "2026-10-23T08:00:00Z");
    localStorage.setItem("kolaretorp-field-progress", JSON.stringify({ "customer-integrity": {} }));
    localStorage.setItem("kolaretorp-customers", JSON.stringify([
      { id: "INT-ONE", name: "Melanie Example", personalNumber: "011", company: "", contact: "Melanie", email: "melanie@example.invalid", phone: "+46 70 123 45 67", address: "Nybro", language: "Deutsch", portalLoginEmail: "", portalPassword: "", portalLoginHistory: [], notes: "", reportMailBody: "", objects: [], balance: "0 SEK", portalStatus: "einladen", createdAt: "2026-10-23T08:00:00Z" },
      { id: "INT-TWO", name: "Other Example", personalNumber: "012", company: "", contact: "Other", email: "", phone: "", address: "Nybro", language: "Deutsch", portalLoginEmail: "", portalPassword: "", portalLoginHistory: [], notes: "", reportMailBody: "", objects: [], balance: "0 SEK", portalStatus: "einladen", createdAt: "2026-10-23T08:00:00Z" },
    ]));
  });
});

test("Neue Kundendublette zeigt drei Entscheidungen, Abbruch erhält Entwurf", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("main.app")).toHaveAttribute("data-ready", "true");
  await openSection(page, "customers");
  await page.getByRole("button", { name: "Neuer Kunde", exact: true }).click();
  await page.getByRole("textbox", { name: "Vorname", exact: true }).fill("Melanie");
  await page.getByRole("textbox", { name: "Nachname", exact: true }).fill("Example");
  await page.getByRole("button", { name: "Kunde anlegen", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Mögliche Kundendublette" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Bestehenden Kunden öffnen" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Trotzdem neuen Kunden anlegen" })).toBeVisible();
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(page.getByRole("textbox", { name: "Vorname", exact: true })).toHaveValue("Melanie");
});

test("Merge benötigt Servervorschau und explizite Bestätigung", async ({ page }) => {
  let merges = 0;
  await page.route("**/api/customer-integrity", async route => {
    const body = route.request().postDataJSON();
    if (body.action === "merge") merges++;
    await route.fulfill({ json: { result: body.action === "preview" ? { sourceId: body.sourceId, targetId: body.targetId, sourceRevision: 1, targetRevision: 1, counts: { homecare_jobs: 1 }, blockers: [] } : { ok: true } } });
  });
  await page.goto("/");
  await expect(page.locator("main.app")).toHaveAttribute("data-ready", "true");
  await openSection(page, "customers");
  await page.getByRole("button", { name: "Kundendubletten prüfen" }).click();
  const dialog = page.getByRole("dialog", { name: "Kundendubletten prüfen" });
  await dialog.getByLabel("Kunde, der archiviert wird").selectOption("INT-ONE");
  await dialog.getByLabel("Kunde, der erhalten bleibt").selectOption("INT-TWO");
  const merge = dialog.getByRole("button", { name: "Kunden zusammenführen" });
  await expect(merge).toBeDisabled();
  await dialog.getByRole("button", { name: "Auswirkungen prüfen" }).click();
  await expect(dialog.getByText("Aufträge: 1")).toBeVisible();
  await expect(merge).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await expect(merge).toBeEnabled();
  expect(merges).toBe(0);
  await merge.click();
  await expect(dialog.getByRole("status")).toContainText("Zusammenführung gespeichert");
  expect(merges).toBe(1);
});
