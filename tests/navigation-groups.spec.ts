import { expect, test } from "@playwright/test";
import { openSection, openSettings } from "./helpers/navigation";

const sections = ["dashboard", "jobs", "planning", "field", "tracking", "customers", "objects", "communication", "billing", "inventory", "analytics", "masterData", "portal"];

for (const width of [1440, 820, 390]) test(`Alle Bereiche bleiben im gruppierten Menü erreichbar: ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/");
  await expect(page.locator("main.app")).toHaveAttribute("data-ready", "true");
  for (const id of sections) {
    await openSection(page, id);
    await expect(page.getByTestId(`nav-${id}`)).toHaveAttribute("aria-current", "page");
    await expect(page.locator(".sidebar .brand")).toBeInViewport();
    await expect(page.locator(".sidebar h1.brand-wordmark")).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  }
  await openSettings(page);
  await expect(page.getByRole("link", { name: "Feedback senden", exact: true })).toBeVisible();
  await page.locator(".sidebar .version").click();
  await expect(page.locator(".version-list")).toBeVisible();
});

test("Mobil vor Ort ist auf dem Handy von jeder Seite mit einem Klick erreichbar", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator("main.app")).toHaveAttribute("data-ready", "true");
  const field = page.getByTestId("tab-field");
  for (const id of sections.filter((section) => section !== "field")) {
    await openSection(page, id);
    await expect(field).toBeInViewport({ ratio: 1 });
    await field.click();
    await expect(field).toHaveAttribute("aria-current", "page");
  }
  await page.getByTestId("tab-more").click();
  await field.click();
  await expect(page.locator(".sidebar .personal-navigation")).toBeHidden();
  await expect(field).toHaveAttribute("aria-current", "page");
});

test("Eine Menügruppe öffnet ohne Seitenwechsel und ist per Tastatur bedienbar", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("main.app")).toHaveAttribute("data-ready", "true");
  const group = page.getByTestId("nav-group-billing");
  await group.focus();
  await page.keyboard.press("Enter");
  await expect(group).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("nav-dashboard")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("nav-inventory")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("nav-inventory")).toBeHidden();
});
