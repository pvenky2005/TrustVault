import { expect, test } from '@playwright/test';

const runSuffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
const password = 'Playwright!Strong#Password2026';

test.describe('VaultSecure End-to-End Security & Sharing Flow', () => {
  test('Full lifecycle: Register -> Upload -> Share VIEW -> Preview -> Immediate Revoke -> Audit Verification -> Admin Guard', async ({
    browser,
  }) => {
    const aliceEmail = `e2e.alice.${runSuffix}@vaultsecure.test`;
    const bobEmail = `e2e.bob.${runSuffix}@vaultsecure.test`;

    const aliceCtx = await browser.newContext();
    const bobCtx = await browser.newContext();
    const alicePage = await aliceCtx.newPage();
    const bobPage = await bobCtx.newPage();

    // 1. Landing page & Register Alice
    await alicePage.goto('/');
    await expect(
      alicePage.getByRole('heading', { name: 'Your Documents. Your Control. Your Trust.' })
    ).toBeVisible();

    await alicePage.goto('/register');
    await alicePage.getByLabel('Full Name').fill('Alice E2E');
    await alicePage.getByLabel('Email Address').fill(aliceEmail);
    await alicePage.getByLabel('Password', { exact: true }).fill(password);
    await alicePage.getByLabel('Confirm Password').fill(password);
    await alicePage.getByRole('button', { name: /Create Secure Account/i }).click();
    await expect(alicePage).toHaveURL(/\/login\?registered=1/);

    // Register Bob
    await bobPage.goto('/register');
    await bobPage.getByLabel('Full Name').fill('Bob E2E');
    await bobPage.getByLabel('Email Address').fill(bobEmail);
    await bobPage.getByLabel('Password', { exact: true }).fill(password);
    await bobPage.getByLabel('Confirm Password').fill(password);
    await bobPage.getByRole('button', { name: /Create Secure Account/i }).click();
    await expect(bobPage).toHaveURL(/\/login\?registered=1/);

    // 2. Login Alice & Bob
    await alicePage.getByLabel('Email Address').fill(aliceEmail);
    await alicePage.getByLabel('Password').fill(password);
    await alicePage.getByRole('button', { name: /^Sign In$/i }).click();
    await expect(alicePage).toHaveURL(/\/dashboard/);

    await bobPage.getByLabel('Email Address').fill(bobEmail);
    await bobPage.getByLabel('Password').fill(password);
    await bobPage.getByRole('button', { name: /^Sign In$/i }).click();
    await expect(bobPage).toHaveURL(/\/dashboard/);

    // 3. Alice uploads a private document
    await alicePage.goto('/upload');
    const fileContent = `VaultSecure E2E Secret Brief ${runSuffix}`;
    await alicePage.locator('#file-upload').setInputFiles({
      name: `e2e-brief-${runSuffix}.txt`,
      mimeType: 'text/plain',
      buffer: Buffer.from(fileContent, 'utf8'),
    });
    await alicePage.getByRole('button', { name: /Upload Private Document/i }).click();
    await expect(alicePage).toHaveURL(/\/documents\/[0-9a-f-]+$/i);
    const docUrl = alicePage.url();
    const docId = docUrl.split('/documents/')[1];
    await expect(alicePage.getByText(fileContent)).toBeVisible();
    await alicePage.getByRole('button', { name: /Verify Integrity/i }).click();
    await expect(alicePage.getByText('Storage Digest Verified')).toBeVisible();

    // 4. Bob cannot access Alice's private document directly
    await bobPage.goto(`/documents/${docId}`);
    await expect(bobPage.getByText('Document Access Blocked')).toBeVisible();

    // 5. Alice shares with Bob (VIEW only)
    await alicePage.goto(`/documents/${docId}/share`);
    await alicePage.getByPlaceholder('Type at least 2 characters...').fill(bobEmail);
    await alicePage.getByRole('button', { name: new RegExp(bobEmail, 'i') }).click();
    await alicePage.getByRole('button', { name: /^Share Document$/i }).click();
    await expect(alicePage.getByText(/Shared .* with/i)).toBeVisible();

    // 6. Bob sees document in Shared With Me, views it, and has NO Download button
    await bobPage.goto('/shared');
    await expect(bobPage.getByText(`e2e-brief-${runSuffix}.txt`)).toBeVisible();
    await bobPage.getByRole('link', { name: /View/i }).first().click();
    await expect(bobPage.getByText(fileContent)).toBeVisible();
    await expect(bobPage.getByText('Preview Only')).toBeVisible();
    await expect(bobPage.getByRole('button', { name: /Download/i })).toHaveCount(0);

    // 7. Alice immediately revokes Bob's access
    await alicePage.getByRole('button', { name: 'Revoke', exact: true }).click();
    await expect(alicePage.getByText(/Access immediately revoked/i)).toBeVisible();

    // 8. Bob immediately loses access when reloading the document URL
    await bobPage.reload();
    await expect(bobPage.getByText('Document Access Blocked')).toBeVisible();

    // 9. Bob cannot access /admin
    await bobPage.goto('/admin');
    await expect(bobPage).toHaveURL(/\/dashboard/);

    // 10. Alice inspects Audit Logs & verified hash chain + Profile & Settings
    await alicePage.goto('/audit');
    await expect(alicePage.getByText(/SHA-256 Hash Chain Verified/i)).toBeVisible();
    await expect(alicePage.getByText(`e2e-brief-${runSuffix}.txt`).first()).toBeVisible();

    await alicePage.goto('/settings');
    await expect(alicePage.getByText('Member Since:')).toBeVisible();
    await expect(alicePage.getByText(/Active Server-Side Sessions/i)).toBeVisible();

    await aliceCtx.close();
    await bobCtx.close();
  });
});
