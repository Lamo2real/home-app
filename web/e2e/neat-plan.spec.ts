/** "Make it neat" on the Plan (docs/LAYOUT-EDITOR.md "Make it neat"). */
import { expect, test } from './test';
import { openPlan, tool } from './helpers';

test('Make it neat says what it did, and the plate closes', async ({ page }) => {
  await openPlan(page);
  await tool(page, 'Make it neat');
  const note = page.getByTestId('neat-note');
  await expect(note.getByRole('status')).toContainText(/already neat|Nothing moved more than/);
  await note.getByRole('button', { name: /^(OK|Keep it)$/ }).click();
  await expect(note).toBeHidden();
});
