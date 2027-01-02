import { expect, test } from "@playwright/test";

for (const scheme of ["light", "dark"] as const) test(`Untere Leiste hebt genau den aktiven Knopf hervor: ${scheme}`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator("main.app")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  if (scheme === "dark") {
    await page.getByRole("button", { name: "Profil und Einstellungen" }).click();
    await page.getByRole("button", { name: "Dunkelmodus" }).click();
    await page.keyboard.press("Escape");
  }
  const ids = ["dashboard", "jobs", "field", "customers", "more"];
  for (const active of ids) {
    await page.getByTestId(`tab-${active}`).click();
    for (const id of ids) {
      const tab = page.getByTestId(`tab-${id}`);
      if (id === active) await expect(tab).toHaveCSS("background-color", "rgb(0, 113, 227)");
      else await expect(tab).not.toHaveCSS("background-color", "rgb(0, 113, 227)");
    }
    await expect(page.getByTestId(`tab-${active}`)).toHaveCSS("color", "rgb(255, 255, 255)");
  }
  await page.getByTestId("nav-billing").click();
  await expect(page.getByTestId("tab-more")).toHaveCSS("background-color", "rgb(0, 113, 227)");
});
