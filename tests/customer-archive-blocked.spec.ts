import { expect, test, type Page } from "@playwright/test";
import { openSection } from "./helpers/navigation";

const openJob = { id: "ARC-J", title: "Alte Reinigung", objectId: "ARC-O", customerId: "ARC-C", description: "Test", internalNotes: "", assignedTo: "Demo", status: "geplant", priority: "normal", type: "Reinigung", dueDate: "2026-12-26", startDate: "2026-12-26", endDate: "2026-12-26", billable: true, checklist: [], serviceIds: [], material: "", workMinutes: 55, schedule: { type: "einmalig", frequency: "wöchentlich", interval: 1, weekdays: [], end: "nie", endDate: "", occurrences: 0, yearInterval: 1 } };

async function seed(page: Page, jobs: unknown[]) {
  await page.addInitScript((seedJobs) => {
      if (localStorage.getItem("archive-test-seeded")) return;
      localStorage.setItem("archive-test-seeded", "1");
      localStorage.setItem("kolaretorp-updated-at", "2026-10-23T08:00:00Z");
      localStorage.setItem("kolaretorp-field-progress", JSON.stringify({ "customer-archive": {} }));
      localStorage.setItem("kolaretorp-customers", JSON.stringify([
        { id: "ARC-C", name: "Testkunde Archiv", personalNumber: "011", company: "", contact: "", email: "", phone: "", address: "Nybro", language: "Deutsch", portalLoginEmail: "", portalPassword: "", portalLoginHistory: [], notes: "", reportMailBody: "", objects: ["ARC-O"], balance: "0 SEK", portalStatus: "einladen", createdAt: "2026-10-23T08:00:00Z" },
      ]));
      localStorage.setItem("kolaretorp-objects", JSON.stringify([{ id: "ARC-O", name: "Testhaus See", type: "Objekt", ownerCustomerId: "ARC-C", owner: "Testkunde Archiv", status: "Saison aktiv", address: "Nybro", region: "Nybro", ownerEmail: "", ownerPhone: "", ownerAddress: "", billingAddressMode: "Eigentümeradresse", billingAddress: "", sizeSqm: 0, plotSqm: 0, rooms: 0, beds: 0, bathrooms: 0, buildYear: 0, carePackage: "", nextVisit: "", lastVisit: "", customFields: {}, media: { images: 0, documents: 0, floorPlans: 0, items: [] }, access: { keySafe: "", alarm: "", parking: "", notes: "" }, utilities: { heating: "", water: "", septic: "", internet: "" }, equipment: [], risks: [] }]));
      localStorage.setItem("kolaretorp-jobs", JSON.stringify(seedJobs));
  }, jobs);
}

for (const mobile of [false, true]) {
  test(`Kunde archivieren nennt Hinderungsgrund und fuehrt zum Objekt ${mobile ? "mobil" : "desktop"}`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    await seed(page, []);
    await page.goto("/");
    await openSection(page, "customers");
    const row = page.locator(".customer-row", { hasText: "Testkunde Archiv" });
    await row.locator("strong").first().click();

    await page.getByRole("button", { name: "Kunde archivieren", exact: true }).click();
    const notice = page.locator(".archive-blocked");
    await expect(notice).toBeVisible();
    await expect(notice).toBeInViewport({ ratio: 1 });
    await expect(notice).toContainText("Kunde kann noch nicht archiviert werden");
    await page.screenshot({ path: test.info().outputPath("hinweis.png") });

    await notice.getByRole("button", { name: "Testhaus See öffnen", exact: true }).click();
    await expect(page.locator(".object-editor-page")).toBeVisible();
    await page.getByRole("button", { name: "Objekt archivieren", exact: true }).click();
    await expect(page.locator(".object-editor-page")).toHaveCount(0);

    await openSection(page, "customers");
    await row.locator("strong").first().click();
    await expect(notice).toHaveCount(0);
    await page.getByRole("button", { name: "Kunde archivieren", exact: true }).click();
    await expect(page.locator(".customer-editor-workspace")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Archivierte Kunden/ })).toContainText("1");
  });
}

test("Objekt archivieren nennt offene Einsaetze direkt beim Knopf", async ({ page }) => {
  await seed(page, [openJob]);
  await page.goto("/");
  await openSection(page, "objects");
  await page.locator(".object-list article", { hasText: "Testhaus See" }).first().click();
  await page.getByRole("button", { name: "Objekt archivieren", exact: true }).click();
  const notice = page.locator(".archive-blocked");
  await expect(notice).toBeInViewport({ ratio: 1 });
  await expect(notice).toContainText("Alte Reinigung");
  await expect(page.locator(".object-editor-page")).toBeVisible();
});
