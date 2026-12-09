import path from "path";
import { expect, test } from "@playwright/test";

test.describe("StudyGo 3-Section Workspace E2E (No Sign-In Gate)", () => {
  test("opens dashboard directly for a new user, shows only the 3 options, uploads plan + saves email, inspects calendar & Holiday, and continues plan from DD-MM-YYYY", async ({
    page,
  }) => {
    const userEmail = `student-${Date.now()}@example.com`;

    // 1. Open root directly -> redirects straight to /dashboard with no sign-in prompt
    await page.goto("/");
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 15_000 });

    // Confirm dashboard displays ONLY the three sections (no sidebar nav or sign-out)
    await expect(page.getByText("Upload Study Plan & Notification Email")).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText("Calendar & Daily Study Plan")).toBeVisible();
    await expect(page.getByText("Study Plans — Active Toggle & Continue From Date")).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign out" })).toHaveCount(0);

    // Empty date shows Holiday on the right side of Section 2
    await expect(page.getByText("Holiday", { exact: true }).first()).toBeVisible();

    // 2. Section 1: Upload CSV study plan & save email below it
    const sampleCsvPath = path.resolve(process.cwd(), "samples/sample-study-plan.csv");
    await page.locator("#dashboard-upload-input").setInputFiles(sampleCsvPath);
    await expect(page.locator('input[value="Mathematics"]')).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: /Confirm & Save Study Plan/i }).click();

    await page.getByLabel(/Email address for study plan reminders/i).fill(userEmail);
    await page.getByRole("button", { name: "Save Email" }).click();
    await expect(page.getByText("Verification pending")).toBeVisible({ timeout: 15_000 });

    // 3. Section 2: Right panel shows 10-12-2026 topics & timings
    await expect(page.getByText("10-12-2026").first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("Percentages").first()).toBeVisible();

    // 4. Section 3: Toggle & Continue Plan from DD-MM-YYYY (12-12-2026)
    await expect(page.getByRole("switch", { name: /Toggle sample-study-plan/i })).toBeVisible();
    const resumeInput = page.getByLabel(/Continue from date \(DD-MM-YYYY\)/i).first();
    await resumeInput.fill("12-12-2026");
    await page.getByRole("button", { name: "Continue Plan" }).first().click();
    await expect(page.getByText("12-12-2026").first()).toBeVisible({ timeout: 15_000 });

    // 5. Remove study plan and confirm dashboard returns to empty Holiday state
    await page.getByRole("button", { name: /Remove sample-study-plan/i }).first().click();
    await expect(
      page.getByText(/No study plans yet\. Upload a document in Section 1 to create your first plan\./i)
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("Holiday", { exact: true }).first()).toBeVisible();

    // 6. Mobile viewport check
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByText("Upload Study Plan & Notification Email")).toBeVisible();
  });
});
