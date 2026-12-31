import { expect, type Locator, type Page } from "@playwright/test";

/** Makes a main menu entry visible: opens its group (desktop, tablet) or the "Mehr" sheet (phone). */
export async function revealSection(page: Page, id: string): Promise<Locator> {
  const entry = page.getByTestId(`nav-${id}`);
  await expect(page.locator("main.app")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  if (await entry.isVisible()) return entry;
  const more = page.getByTestId("tab-more");
  if (await more.isVisible()) await more.click();
  else await page.locator(".nav-group", { has: page.locator(`[data-testid="nav-${id}"]`) }).locator(".nav-group-toggle").click();
  await expect(entry).toBeVisible();
  return entry;
}

export async function openSection(page: Page, id: string) {
  await (await revealSection(page, id)).click();
}

/** Administration, Feedback and Version live in the settings group. */
export async function openSettings(page: Page) {
  const more = page.getByTestId("tab-more");
  const toggle = (await more.isVisible()) ? more : page.getByTestId("nav-group-settings");
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
}

export async function openProfileMenu(page: Page) {
  const trigger = page.locator(".profile-menu-trigger");
  if ((await trigger.getAttribute("aria-expanded")) !== "true") await trigger.click();
}

export async function switchTheme(page: Page, name: string) {
  await openProfileMenu(page);
  await page.getByRole("button", { name, exact: true }).click();
}

export async function switchLanguage(page: Page, language: string) {
  await openProfileMenu(page);
  await page.locator(".app-toolbar-language select").selectOption(language);
}

/** Opens the "…" menu of one job row. */
export async function openRowMenu(row: Locator) {
  const trigger = row.locator(".more-menu-trigger").first();
  if ((await trigger.getAttribute("aria-expanded")) !== "true") await trigger.click();
}
