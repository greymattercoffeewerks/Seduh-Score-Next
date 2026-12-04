// The admin console's navigation and Sign out buttons live in the left rail. From 861px the rail is beside the page;
// below it (the 360px these specs run at) it is a drawer behind the Menu button, closed until pressed, and its links
// are out of the page until then. `openRail(page)` opens it when it is closed and does nothing when the rail is
// beside the page (no Menu button) or already open. Call it before a click on a link or button inside the rail.
export async function openRail(page) {
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  if ((await menu.count()) === 0 || !(await menu.isVisible())) return;
  if ((await menu.getAttribute('aria-expanded')) !== 'true') await menu.click();
}
