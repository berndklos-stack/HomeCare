import { expect, test } from "@playwright/test";

test("Neuer Auftrag ueberschreibt keinen vorhandenen Auftrag und startet in Mobil vor Ort leer", async ({ page }) => {
  await page.route("**/api/vehicle-positions**", route => route.fulfill({ json: { data: [] } }));
  await page.addInitScript(() => {
    if (localStorage.getItem("job-id-fixture")) return;
    localStorage.setItem("job-id-fixture", "1");
    // Die alte Nummernvergabe (2410 + Anzahl) traf bei drei Auftraegen genau JOB-2413.
    const job = { title: "Alte Reinigung", objectId: "OBJ-1001", customerId: "CUS-1001", description: "Test", internalNotes: "", assignedTo: "Demo", status: "geplant", priority: "normal", type: "Reinigung", dueDate: "2026-12-26", startDate: "2026-12-26", endDate: "2026-12-26", billable: true, checklist: ["Auftrag dokumentieren"], serviceIds: [], workMinutes: 55, schedule: { type: "einmalig", frequency: "wöchentlich", interval: 1, weekdays: [], end: "nie", endDate: "", occurrences: 0, yearInterval: 1 } };
    localStorage.setItem("kolaretorp-jobs", JSON.stringify(["JOB-2411", "JOB-2412", "JOB-2413"].map(id => ({ ...job, id, title: `${job.title} ${id}` }))));
    localStorage.setItem("kolaretorp-field-progress", JSON.stringify({ "JOB-2413": { "Auftrag dokumentieren": { completed: true, minutes: "55", note: "Notiz vom letzten Einsatz", photos: [] } } }));
  });
  const stored = () => page.evaluate(() => ({
    jobs: JSON.parse(localStorage.getItem("kolaretorp-jobs") || "[]") as Array<{ id: string; title: string }>,
    progress: JSON.parse(localStorage.getItem("kolaretorp-field-progress") || "{}") as Record<string, unknown>,
  }));

  await page.goto("/");
  await expect(page.locator("main.app")).toHaveAttribute("data-ready", "true");
  await page.getByRole("button", { name: "Aufträge", exact: true }).first().click();
  for (const title of ["Neue Reinigung A", "Neue Reinigung B"]) {
    await page.getByRole("button", { name: "Neuer Auftrag", exact: true }).click();
    const form = page.locator(".modal").last();
    await form.getByLabel("Titel", { exact: true }).fill(title);
    await form.locator(".job-form-topline select").selectOption("OBJ-1001");
    await form.getByRole("button", { name: "Auftrag anlegen", exact: true }).click();
    await expect.poll(async () => (await stored()).jobs.some(job => job.title === title)).toBe(true);
  }

  const { jobs, progress } = await stored();
  expect(jobs).toHaveLength(5);
  expect(new Set(jobs.map(job => job.id)).size).toBe(5);
  expect(jobs.find(job => job.id === "JOB-2413")?.title).toBe("Alte Reinigung JOB-2413");
  expect(progress["JOB-2413"]).toMatchObject({ "Auftrag dokumentieren": { note: "Notiz vom letzten Einsatz" } });

  await page.getByRole("button", { name: "Mobil vor Ort", exact: true }).first().click();
  await page.getByRole("button", { name: /Neue Reinigung A/ }).first().click();
  await expect(page.getByText("Auftrag dokumentieren", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Notiz vom letzten Einsatz")).toHaveCount(0);
  await expect.poll(async () => page.locator("textarea, input").evaluateAll(nodes => nodes.some(node => (node as HTMLInputElement).value === "Notiz vom letzten Einsatz"))).toBe(false);
});
