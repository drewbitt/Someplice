import type { Page } from '@playwright/test';
import { expect, openTestDb, resetTestDb, test } from './fixtures';
import { createNetworkSwitch } from './network';
import { dateKeyInZone, dayOfWeekFromDate, previousDateKey } from '../src/lib/utils/index';

test.beforeEach(resetTestDb);

async function createGoal(page: Page, title = 'Read') {
	await page.goto('/goals');
	await page.getByRole('button', { name: 'New Goal', exact: true }).click();
	await page.getByRole('textbox', { name: 'Goal title', exact: true }).fill(title);
	await page.getByRole('button', { name: 'Create goal', exact: true }).click();
	await expect(page.locator('.goal-box-title').last()).toHaveText(title);
}

test('index page redirects to Today', async ({ page }) => {
	await page.goto('/');
	await expect(page).toHaveURL(/\/today$/);
	await expect(page.locator('header a[href="/today"]')).toHaveAttribute('aria-current', 'page');
});

test('Today page shows text when no goals are set', async ({ page }) => {
	await page.goto('/today');
	await expect(
		page.getByRole('alert').getByText('You have no goals. Please add some goals first.')
	).toBeVisible();
});

test('Today renders the same goal codes and configured date before and after hydration', async ({
	page,
	browser,
	baseURL
}) => {
	const timeZone = 'Etc/GMT+12';
	const day = dateKeyInZone(timeZone);
	const date = `${day}T12:00:00.000Z`;
	const db = openTestDb();
	try {
		db.prepare("INSERT INTO user_settings(userId,key,value) VALUES('default','timezone',?)").run(
			timeZone
		);
		for (let id = 1; id <= 4; id++) {
			db.prepare(
				"INSERT INTO goals(id,userId,active,orderNumber,title,color) VALUES(?,'default',?,?,?,?)"
			).run(id, id === 4 ? 0 : 1, id === 4 ? 0 : id, `SSR goal ${id}`, 'navy');
			db.prepare('INSERT INTO goal_logs(goalId,type,date,orderNumber) VALUES(?,?,?,?)').run(
				id,
				id === 4 ? 'end' : 'start',
				date,
				id
			);
			db.prepare(
				"INSERT INTO intentions(userId,goalId,orderNumber,status,text,subIntentionQualifier,day,date) VALUES('default',?,?,?,?,?,?,?)"
			).run(
				id,
				id,
				id === 3 ? 'not_today' : 'pending',
				`SSR action ${id}`,
				id === 2 ? 'a' : null,
				day,
				date
			);
		}
		const yesterday = previousDateKey(day);
		db.prepare(
			"INSERT INTO intentions(userId,goalId,orderNumber,status,text,day,date) VALUES('default',1,1,'pending','SSR action 1',?,?)"
		).run(yesterday, `${yesterday}T12:00:00.000Z`);
		db.prepare("INSERT INTO outcomes(userId,date,reviewed) VALUES('default',?,1)").run(yesterday);
	} finally {
		db.close();
	}
	const serverContext = await browser.newContext({ javaScriptEnabled: false });
	try {
		const serverPage = await serverContext.newPage();
		await serverPage.goto(`${baseURL}/today`);
		await page.goto('/today');
		for (const view of [serverPage, page]) {
			for (const [index, code] of ['1))', '2a)', '-3)', 'x4)'].entries()) {
				await expect(
					view.getByRole('listitem', { name: `${code} SSR action ${index + 1}`, exact: true })
				).toBeVisible();
			}
			await expect(
				view.getByRole('button', {
					name: `Add more ${dayOfWeekFromDate(new Date(day))} intentions`
				})
			).toBeVisible();
			await expect(
				view.getByRole('heading', {
					name: new Intl.DateTimeFormat('en-US', {
						weekday: 'long',
						month: 'short',
						day: 'numeric',
						timeZone: 'UTC'
					}).format(new Date(day)),
					exact: true
				})
			).toBeVisible();
		}
	} finally {
		await serverContext.close();
	}
});

test('theme toggle persists dark mode across reload', async ({ page }) => {
	await page.goto('/');
	const readPalette = () =>
		page.evaluate(() => {
			const styles = getComputedStyle(document.documentElement);
			return { backgroundColor: styles.backgroundColor, color: styles.color };
		});
	const lightPalette = await readPalette();

	await page.getByRole('button', { name: 'Toggle theme' }).click();
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
	expect(await page.evaluate(() => localStorage.getItem('theme'))).toBe('dark');
	const darkPalette = await readPalette();
	expect(darkPalette.backgroundColor).not.toBe(lightPalette.backgroundColor);
	expect(darkPalette.color).not.toBe(lightPalette.color);

	await page.reload();
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
	expect(await readPalette()).toEqual(darkPalette);
});

test('Tailwind and DaisyUI layout keeps pages and modals within the viewport', async ({ page }) => {
	const db = openTestDb();
	try {
		const today = new Date().toISOString().slice(0, 10);
		db.prepare(
			"INSERT INTO user_settings(userId,key,value) VALUES('default','timezone','UTC') ON CONFLICT(userId,key) DO UPDATE SET value='UTC'"
		).run();
		db.prepare(
			"INSERT INTO goals(id,userId,active,orderNumber,title,color) VALUES(1,'default',1,1,'Read','navy')"
		).run();
		db.prepare(
			"INSERT INTO intentions(id,userId,goalId,orderNumber,status,text,day,date) VALUES(1,'default',1,1,'pending','Read a chapter',?,?)"
		).run(today, `${today}T12:00:00.000Z`);
	} finally {
		db.close();
	}

	for (const viewport of [
		{ width: 320, height: 720 },
		{ width: 1280, height: 800 }
	]) {
		await page.setViewportSize(viewport);
		for (const route of ['/today', '/goals']) {
			await page.goto(route);
			const overflow = await page.evaluate(
				() => document.documentElement.scrollWidth - window.innerWidth
			);
			expect(
				overflow,
				`${route} at ${viewport.width}px should not overflow horizontally`
			).toBeLessThanOrEqual(0);
		}
	}

	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/today');
	await page.getByRole('button', { name: 'Timer settings' }).click();
	const dialog = page.locator('dialog[open]');
	await expect(dialog).toBeVisible();
	expect(await dialog.evaluate((el) => el.matches(':modal'))).toBe(true);
	const box = await dialog.locator('.modal-box').boundingBox();
	expect(box).not.toBeNull();
	expect(box!.width).toBeGreaterThan(200);
	expect(box!.height).toBeGreaterThan(100);
	expect(box!.x).toBeGreaterThanOrEqual(0);
	expect(box!.y).toBeGreaterThanOrEqual(0);
	expect(box!.x + box!.width).toBeLessThanOrEqual(390);
	expect(box!.y + box!.height).toBeLessThanOrEqual(844);
});

test('Settings API scopes stay borderless and fit mobile', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/settings');
	const scopes = page.getByRole('group', { name: 'Scopes', exact: true });
	await expect(scopes.locator('label').first()).toBeVisible();
	for (const label of await scopes.locator('label').all()) {
		await expect(label).toHaveCSS('border-top-width', '0px');
		await expect(label).toHaveCSS('border-right-width', '0px');
		await expect(label).toHaveCSS('border-bottom-width', '0px');
		await expect(label).toHaveCSS('border-left-width', '0px');
	}
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
	).toBeLessThanOrEqual(0);
});

test('Settings attachments submit enhanced timezone and token forms', async ({ page }) => {
	await page.goto('/settings');
	await page.locator('#timezone-input').fill('UTC');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText(/^Saved UTC/)).toBeVisible();

	await page.locator('#token-name-input').fill('Attachment test token');
	await page.getByRole('button', { name: 'Create token', exact: true }).click();
	const tokenRow = page.locator('li').filter({ hasText: 'Attachment test token' });
	await expect(tokenRow).toBeVisible();
	await expect(page.getByText('Copy this token now — it will not be shown again:')).toBeVisible();

	await tokenRow.getByRole('button', { name: 'Revoke', exact: true }).click();
	await expect(tokenRow).toHaveCount(0);
});

test('a new goal stays unsaved until submission and cancellation leaves no history', async ({
	page
}) => {
	await page.goto('/goals');
	const newGoal = page.getByRole('button', { name: 'New Goal', exact: true });
	await expect(newGoal).toHaveCSS('cursor', 'pointer');
	await newGoal.click();
	const title = page.getByRole('textbox', { name: 'Goal title', exact: true });
	await expect(title).toBeFocused();
	await expect(page.getByRole('button', { name: 'Create goal', exact: true })).toBeDisabled();
	await title.fill('Maybe later');
	await page.getByRole('button', { name: 'Cancel', exact: true }).click();
	await expect(newGoal).toBeFocused();
	await newGoal.click();
	await expect(title).toHaveValue('');
	await title.fill('Another idea');
	await title.press('Escape');
	await expect(newGoal).toBeFocused();
	const db = openTestDb();
	try {
		expect(db.prepare('SELECT COUNT(*) AS count FROM goals').get()).toEqual({ count: 0 });
		expect(db.prepare('SELECT COUNT(*) AS count FROM goal_logs').get()).toEqual({ count: 0 });
	} finally {
		db.close();
	}
	await newGoal.click();
	await title.fill('Build a reading habit');
	await title.press('Enter');
	await expect(page.locator('.goal-box-title')).toHaveText('Build a reading habit');
	await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
	await page.reload();
	await expect(page.locator('.goal-box-title')).toHaveText('Build a reading habit');
});

test('intentions typed on Today persist across reload', async ({ page }) => {
	// Today hides the editor until a goal exists
	await createGoal(page);

	await page.goto('/today');
	const editor = page.locator('.goal__editor__textarea');
	await editor.fill('1) write tests');
	await expect(editor).toHaveValue('1) write tests');
	await expect
		.poll(() => page.evaluate(() => localStorage.getItem('todaysIntentions')))
		.toBe(JSON.stringify('1) write tests'));

	await page.reload();
	await expect(page.locator('.goal__editor__textarea')).toHaveValue('1) write tests');
});

test('intention text activates with mouse and keyboard, and row reordering persists', async ({
	page
}) => {
	await createGoal(page);
	await page.goto('/today');
	await page
		.getByRole('textbox', { name: 'Daily intentions' })
		.fill('1) First step\n1) Second step');
	await page.getByRole('button', { name: /^Set \w+ intentions$/ }).click();
	const first = page.getByRole('button', { name: '1) First step', exact: true });
	const second = page.getByRole('button', { name: '1) Second step', exact: true });
	await first.click();
	await expect(first).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('[aria-current="step"]')).toContainText('Second step');
	await first.press('Enter');
	await expect(first).toHaveAttribute('aria-pressed', 'false');
	await second.press('Space');
	await expect(second).toHaveAttribute('aria-pressed', 'true');
	await second.click();
	await expect(second).toHaveAttribute('aria-pressed', 'false');
	const firstRow = page.getByRole('listitem', { name: '1) First step', exact: true });
	await firstRow.focus();
	await firstRow.press('Enter');
	await expect(first).toBeDisabled();
	const reordered = page.waitForResponse((response) =>
		response.url().includes('/api/rpc/intentions/reorder')
	);
	await firstRow.press('ArrowUp');
	expect((await reordered).ok()).toBe(true);
	await expect(page.locator('.intention-row').first()).toContainText('First step');
	await page.keyboard.press('Escape');
	await expect(first).toBeEnabled();
	await page.reload();
	await expect(page.locator('.intention-row').first()).toContainText('First step');
	await expect(page.locator('[aria-current="step"]')).toContainText('First step');
});

test('completed intentions collect above the active queue and reopening persists as next', async ({
	page
}) => {
	await createGoal(page);
	await page.goto('/today');
	await page
		.getByRole('textbox', { name: 'Daily intentions' })
		.fill('1) First\n1) Second\n1) Third\n1) Fourth');
	await page.getByRole('button', { name: /^Set \w+ intentions$/ }).click();
	const rows = page.locator('.intention-row .goal-text');
	const action = (text: string) => page.getByRole('button', { name: `1) ${text}`, exact: true });
	await page.getByRole('checkbox', { name: '1) Third', exact: true }).check();
	await expect(rows).toHaveText(['1) Third', '1) First', '1) Second', '1) Fourth']);
	await expect(page.locator('[aria-current="step"]')).toContainText('First');
	await action('First').click();
	await expect(action('First')).toHaveAttribute('aria-pressed', 'true');
	await action('Fourth').click();
	await expect(rows).toHaveText(['1) Third', '1) First', '1) Fourth', '1) Second']);
	await expect(page.locator('[aria-current="step"]')).toContainText('Second');
	await page.reload();
	await expect(rows).toHaveText(['1) Third', '1) First', '1) Fourth', '1) Second']);
	await action('Fourth').press('Space');
	await expect(action('Fourth')).toHaveAttribute('aria-pressed', 'false');
	await expect(action('Fourth')).toBeFocused();
	await expect(page.locator('[aria-current="step"]')).toContainText('Fourth');
	await action('Third').press('Enter');
	await expect(rows).toHaveText(['1) First', '1) Third', '1) Fourth', '1) Second']);
	await page.reload();
	await expect(rows).toHaveText(['1) First', '1) Third', '1) Fourth', '1) Second']);
	await expect(page.locator('[aria-current="step"]')).toContainText('Third');
	for (const text of ['Third', 'Fourth', 'Second']) {
		await action(text).click();
		await expect(action(text)).toHaveAttribute('aria-pressed', 'true');
	}
	await expect(page.locator('[aria-current="step"]')).toHaveCount(0);
});

test('a cleared draft stays cleared across navigation and reload', async ({ page }) => {
	await createGoal(page);
	await page.evaluate(() => {
		localStorage.setItem('todaysIntentions', JSON.stringify('1) draft'));
	});
	await page.goto('/today');
	const editor = page.getByRole('textbox', { name: 'Daily intentions' });
	await expect(editor).toHaveValue('1) draft');
	await editor.fill('');
	await page.getByRole('link', { name: 'Goals', exact: true }).click();
	await page.getByRole('link', { name: 'Today', exact: true }).click();
	await expect(editor).toHaveValue('');
	await page.reload();
	await expect(editor).toHaveValue('');
	await editor.fill('null');
	await page.reload();
	await expect(editor).toHaveValue('null');
});

test('Today loads missed intentions in the stored timezone on a fresh browser visit', async ({
	browser
}) => {
	const now = new Date();
	const today = dateKeyInZone('UTC', now);
	const yesterday = previousDateKey(today);
	const threeDaysAgo = previousDateKey(previousDateKey(yesterday));
	// Deliberately use a browser whose calendar date differs from the stored zone.
	const browserZone = now.getUTCHours() >= 10 ? 'Pacific/Kiritimati' : 'Etc/GMT+12';
	const db = openTestDb();
	try {
		db.prepare(
			"INSERT INTO user_settings(userId, key, value) VALUES('default', 'timezone', 'UTC') ON CONFLICT(userId, key) DO UPDATE SET value = excluded.value"
		).run();
		db.prepare(
			"INSERT INTO goals(id,userId,active,orderNumber,title,color) VALUES(1,'default',1,1,'Read','navy')"
		).run();
		for (const [index, date] of [threeDaysAgo, yesterday].entries()) {
			db.prepare(
				"INSERT INTO intentions(userId,goalId,orderNumber,status,text,day,date) VALUES('default',1,1,'not_today',?,?,?)"
			).run(`Stored-zone recovery ${index}`, date, `${date}T12:00:00.000Z`);
			db.prepare("INSERT INTO outcomes(userId,date,reviewed) VALUES('default',?,1)").run(date);
		}
	} finally {
		db.close();
	}
	const context = await browser.newContext({ timezoneId: browserZone });
	try {
		const page = await context.newPage();
		await page.goto('/today');
		for (const index of [0, 1]) {
			await expect(
				page.getByRole('button', { name: `Add to today: Stored-zone recovery ${index}` })
			).toBeVisible();
		}
		await page
			.getByRole('textbox', { name: 'Daily intentions' })
			.fill('1) timezone refresh persists');
		await page.getByRole('button', { name: /^Set \w+ intentions$/ }).click();
		const intention = page.getByRole('listitem', {
			name: '1) timezone refresh persists',
			exact: true
		});
		await expect(intention).toBeVisible();
		await page.reload();
		await expect(intention).toBeVisible();
	} finally {
		await context.close();
	}
});

test('failed goal saves preserve the draft for retry or cancellation', async ({
	page,
	allowExpectedErrors
}) => {
	allowExpectedErrors(/^console\.error:/);
	await createGoal(page);
	await page.getByRole('button', { name: 'Edit', exact: true }).click();
	const title = page.locator('.goal-box-title-editable input').last();
	const description = page.locator('.goal-box-description-editable textarea').last();
	const originalTitle = await title.inputValue();
	await title.fill('Draft preserved after failure');
	await description.fill('Unsaved description');

	await page.route('**/api/rpc/goals/edit*', (route) => route.abort('failed'));
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.locator('.alert-error')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
	await expect(title).toHaveValue('Draft preserved after failure');
	await expect(description).toHaveValue('Unsaved description');

	await page.getByRole('button', { name: 'Cancel', exact: true }).click();
	await expect(page.locator('.goal-box-title').last()).toHaveText(originalTitle);
	await page.getByRole('button', { name: 'Edit', exact: true }).click();
	await title.fill('Retry persisted');
	await description.fill('Retry description');
	const failedRetry = page.waitForEvent('requestfailed', {
		predicate: (request) => request.url().includes('/api/rpc/goals/edit')
	});
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await failedRetry;
	await expect(title).toHaveValue('Retry persisted');
	await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();

	await page.unroute('**/api/rpc/goals/edit*');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
	await expect(page.locator('.goal-box-title').last()).toHaveText('Retry persisted');
	await page.reload();
	await expect(page.locator('.goal-box-title').last()).toHaveText('Retry persisted');
	await expect(page.locator('.goal-box-description').last()).toHaveText('Retry description');
});

test.describe('Goals reordering', () => {
	// Routing failures must reach Playwright, including on WebKit after PWA installation.
	test.use({ serviceWorkers: 'block' });

	test('reordering goals preserves a rename from another tab and rolls back a failed drop', async ({
		page,
		context,
		allowExpectedErrors
	}) => {
		allowExpectedErrors(/^console\.error:/);
		await createGoal(page, 'Read');
		await createGoal(page, 'Write');
		const other = await context.newPage();
		await other.goto('/goals');
		await other.getByRole('button', { name: 'Edit', exact: true }).click();
		await other.getByRole('textbox', { name: 'Goal title' }).first().fill('Read fiction');
		await other.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(other.locator('.goal-box-title').first()).toHaveText('Read fiction');

		const cards = page.locator('#goals-list-container > [role=listitem]');
		const titles = cards.locator('.goal-box-title');
		await expect(titles).toHaveText(['Read', 'Write']);
		await page.getByRole('button', { name: 'Enable renumber goals' }).click();
		const moveFirstGoal = async () => {
			await cards.first().focus();
			await page.keyboard.press('Space');
			await page.keyboard.press('ArrowDown');
			await page.keyboard.press('Space');
		};

		await page.route('**/api/rpc/goals/reorder*', (route) => route.abort('failed'));
		await moveFirstGoal();
		await expect(page.locator('.alert-error')).toBeVisible();
		await expect(titles).toHaveText(['Read', 'Write']);
		await page.unroute('**/api/rpc/goals/reorder*');

		await moveFirstGoal();
		await expect(titles).toHaveText(['Write', 'Read fiction']);
		await other.reload();
		await expect(other.locator('.goal-box-title')).toHaveText(['Write', 'Read fiction']);
		await other.close();
	});
});

test('goal edit preserves another tab’s rename and reorder', async ({ page, context }) => {
	await createGoal(page, 'Read');
	await createGoal(page, 'Write');
	await page.getByRole('button', { name: 'Edit', exact: true }).click();
	await page.getByRole('textbox', { name: 'Goal title' }).first().fill('Read fiction');

	const other = await context.newPage();
	try {
		await other.goto('/goals');
		await other.getByRole('button', { name: 'Edit', exact: true }).click();
		await other.getByRole('textbox', { name: 'Goal title' }).last().fill('Write daily');
		await other.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(other.locator('.goal-box-title').last()).toHaveText('Write daily');
		await other.getByRole('button', { name: 'Enable renumber goals' }).click();
		await other.locator('#goals-list-container > [role=listitem]').first().focus();
		await other.keyboard.press('Space');
		await other.keyboard.press('ArrowDown');
		await other.keyboard.press('Space');
		await expect(other.locator('.goal-box-title')).toHaveText(['Write daily', 'Read']);
		const reordered = openTestDb();
		try {
			await expect
				.poll(() => reordered.prepare('SELECT title FROM goals WHERE orderNumber = 1').get()?.title)
				.toBe('Write daily');
		} finally {
			reordered.close();
		}

		await page.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(page.locator('.goal-box-title')).toHaveText(['Write daily', 'Read fiction']);
	} finally {
		await other.close();
	}
});

test('a Journey checkbox save preserves another tab’s verdict and completion', async ({
	page,
	context
}) => {
	const date = new Date().toISOString().slice(0, 10);
	const db = openTestDb();
	try {
		db.prepare(
			"INSERT INTO goals(id,userId,active,orderNumber,title,color) VALUES(1,'default',1,1,'Read','navy')"
		).run();
		db.prepare("INSERT INTO goal_logs(goalId,type,date,orderNumber) VALUES(1,'start',?,1)").run(
			`${date}T00:00:00.000Z`
		);
		db.prepare(
			"INSERT INTO intentions(userId,goalId,orderNumber,status,text,day,date) VALUES('default',1,1,'pending','Read a chapter',?,?)"
		).run(date, `${date}T12:00:00.000Z`);
		db.prepare(
			"INSERT INTO intentions(userId,goalId,orderNumber,status,text,day,date) VALUES('default',1,2,'pending','Read a summary',?,?)"
		).run(date, `${date}T12:00:00.000Z`);
		db.prepare("INSERT INTO outcomes(userId,date,reviewed) VALUES('default',?,1)").run(date);

		await page.goto('/journey');
		const reverted = page.getByRole('checkbox', { name: 'Read a chapter' });
		await reverted.click();
		await reverted.click();
		await expect(reverted).not.toBeChecked();

		const other = await context.newPage();
		try {
			await other.goto('/journey');
			const review = (tab: Page) =>
				tab.getByRole('group', { name: 'List of Outcomes for the day' });
			await other.getByRole('checkbox', { name: 'Read a chapter' }).click();
			await other.getByRole('button', { name: 'yes', exact: true }).click();
			await review(other).getByRole('button', { name: 'Save', exact: true }).click();
			await expect(review(other).getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
			expect(db.prepare('SELECT verdict FROM outcome_verdicts').get()?.verdict).toBe('enough');

			await review(page).getByRole('checkbox', { name: 'Read a summary' }).click();
			await review(page).getByRole('button', { name: 'Save', exact: true }).click();
			await expect(review(page).getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
			expect(db.prepare('SELECT status FROM intentions ORDER BY orderNumber').all()).toEqual([
				{ status: 'done' },
				{ status: 'done' }
			]);
			expect(db.prepare('SELECT verdict FROM outcome_verdicts').get()?.verdict).toBe('enough');
		} finally {
			await other.close();
		}
	} finally {
		db.close();
	}
});

test('Journey refreshes server and paginated days without duplicating milestones', async ({
	page
}) => {
	const day = new Date().toISOString().slice(0, 10);
	const dates = Array.from({ length: 17 }, (_, index) => {
		const date = new Date(`${day}T12:00:00.000Z`);
		date.setUTCDate(date.getUTCDate() - index);
		return date.toISOString().slice(0, 10);
	});
	const olderDay = dates[dates.length - 1];
	const db = openTestDb();
	try {
		const inserted = db
			.prepare(
				"INSERT INTO goals(userId, active, title, description, color, orderNumber) VALUES('default', 1, 'Journey goal', '', 'red', 1)"
			)
			.run();
		const goal = { id: Number(inserted.lastInsertRowid) };
		db.prepare(
			"INSERT INTO goal_logs(goalId, type, date, orderNumber) VALUES(?, 'start', ?, 1)"
		).run(goal.id, `${olderDay}T00:00:00.000Z`);
		if (!goal || typeof goal.id !== 'number') throw new Error('Expected an active goal');
		db.prepare("UPDATE goal_logs SET date = ? WHERE goalId = ? AND type = 'start'").run(
			`${olderDay}T00:00:00.000Z`,
			goal.id
		);
		const insertOutcome = db.prepare(
			"INSERT OR IGNORE INTO outcomes(userId, date, reviewed) VALUES('default', ?, 1)"
		);
		for (const date of dates) insertOutcome.run(date);
		for (const [date, text] of [
			[day, 'Server milestone'],
			[olderDay, 'Paginated milestone']
		]) {
			db.prepare(
				'INSERT INTO priorities(goalId, text, createdAt, completedAt) VALUES(?, ?, ?, ?)'
			).run(goal.id, text, `${date}T00:00:00.000Z`, `${date}T12:00:00.000Z`);
		}
	} finally {
		db.close();
	}

	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await page.goto('/journey');
	await expect(
		page.getByText('★ 1 completed top priority: Server milestone', { exact: true })
	).toHaveCount(1);
	await page.getByRole('button', { name: 'Load older days' }).click();
	await expect(page.locator(`#journey-outcomes-box-${dates[15]}`)).toBeVisible();
	await expect(page.locator(`#journey-outcomes-box-${olderDay}`)).toBeVisible();

	function refreshKind(url: string) {
		const path = new URL(url).pathname;
		if (path === '/journey/__data.json') return 'window';
		if (path === '/api/rpc/journey/day') return 'day';
	}

	const refreshes: string[] = [];
	page.on('request', (request) => {
		const kind = refreshKind(request.url());
		if (kind) refreshes.push(kind);
	});

	for (const [date, text] of [
		[day, 'Server milestone'],
		[olderDay, 'Paginated milestone']
	]) {
		const box = page.locator(`#journey-outcomes-box-${date}`);
		const review = box.getByRole('listitem', { name: 'Review Goal Box' }).first();
		for (const verdict of ['yes', 'no']) {
			if (verdict === 'no') {
				await review
					.getByRole('button', { name: 'Add another outcome not already listed' })
					.click();
			}
			await review.getByRole('button', { name: verdict, exact: true }).click();
			const expectedRefresh = date === olderDay ? 'day' : 'window';
			refreshes.length = 0;
			const reconciled = page.waitForResponse(
				(response) => response.ok() && refreshKind(response.url()) === expectedRefresh
			);
			await box.getByRole('button', { name: 'Save', exact: true }).click();
			await reconciled;
			await expect(box).toBeEnabled();
			expect(refreshes).toEqual([expectedRefresh]);
			await expect(box.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
			await expect(
				page.getByText(`★ 1 completed top priority: ${text}`, { exact: true })
			).toHaveCount(1);
			await expect(page.locator(`#journey-outcomes-box-${olderDay}`)).toBeVisible();
			expect(errors).toEqual([]);
		}
	}
	await page.reload();
	await expect(
		page.getByText('★ 1 completed top priority: Server milestone', { exact: true })
	).toHaveCount(1);
	expect(errors).toEqual([]);
});

test('failed additional intention saves retry the corrected draft without rewriting existing rows', async ({
	page,
	allowExpectedErrors
}) => {
	allowExpectedErrors(/^console\.error:/);
	allowExpectedErrors(/^http 500:.*intentions\/updateIntentions/);
	const db = openTestDb();
	const timestamp = new Date().toISOString();
	try {
		const inserted = db
			.prepare(
				"INSERT INTO goals(userId, active, title, description, color, orderNumber) VALUES('default', 1, 'Read', '', 'navy', 1)"
			)
			.run();
		const goalId = Number(inserted.lastInsertRowid);
		db.prepare(
			"INSERT INTO goal_logs(goalId, type, date, orderNumber) VALUES(?, 'start', ?, 1)"
		).run(goalId, timestamp);
		db.prepare(
			"INSERT INTO intentions(userId, goalId, text, day, date, orderNumber, status) VALUES('default', ?, 'Original', ?, ?, 1, 'pending')"
		).run(goalId, timestamp.slice(0, 10), timestamp);
	} finally {
		db.close();
	}
	await page.goto('/today');
	await page.getByRole('button', { name: /^Add more \w+ intentions$/ }).click();
	const editor = page.getByRole('textbox', { name: 'Daily intentions' });
	await editor.fill('1) Stale draft');
	await page.route('**/api/rpc/intentions/updateIntentions*', (route) =>
		route.fulfill({ status: 500, body: 'offline' })
	);
	await page.getByRole('button', { name: /^Set \w+ intentions$/ }).click();
	await expect(page.getByText('Error saving intentions', { exact: true })).toBeVisible();
	await editor.fill('1) Corrected draft');
	await page.unroute('**/api/rpc/intentions/updateIntentions*');
	await page.getByRole('button', { name: /^Set \w+ intentions$/ }).click();
	await expect(editor).not.toBeVisible();
	const saved = openTestDb();
	try {
		expect(
			saved.prepare('SELECT text, status, orderNumber FROM intentions ORDER BY orderNumber').all()
		).toEqual([
			{ text: 'Original', status: 'pending', orderNumber: 1 },
			{ text: 'Corrected draft', status: 'pending', orderNumber: 2 }
		]);
	} finally {
		saved.close();
	}
});

test('controlled worker serves assets offline but never dynamic pages, data or APIs', async ({
	page,
	context,
	baseURL,
	allowExpectedErrors
}) => {
	allowExpectedErrors(/^console\.error:/);
	// Firefox's setOffline also blocks worker responses, so fail real network connections.
	const network = await createNetworkSwitch(baseURL!);
	try {
		await page.goto(`${network.url}/today`);
		await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
		await page.reload();
		await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
		const cached = await page.evaluate(async () => {
			const names = (await caches.keys()).filter((name) => name.startsWith('someplice-'));
			const entries = await Promise.all(
				names.map(async (name) =>
					(await (await caches.open(name)).keys()).map((request) => new URL(request.url).pathname)
				)
			);
			return entries.flat();
		});
		expect(cached.length).toBeGreaterThan(0);
		expect(cached.some((path) => path.startsWith('/_app/immutable/'))).toBe(true);
		expect(cached).not.toContain('/today');
		expect(cached.some((path) => path.startsWith('/api/rpc'))).toBe(false);
		const script = cached.find(
			(path) => path.startsWith('/_app/immutable/') && path.endsWith('.js')
		);
		expect(script).toBeDefined();
		const dynamicPaths = ['/today', '/today/__data.json', '/api/rpc/goals/list'];
		const statuses = await page.evaluate(
			async (paths) =>
				Promise.all(paths.map(async (path) => (await fetch(path, { cache: 'no-store' })).status)),
			dynamicPaths
		);
		expect(statuses).toEqual([200, 200, 200]);
		const readAsset = () =>
			page.evaluate(async (path) => (await fetch(path, { cache: 'no-store' })).text(), script!);
		const onlineAsset = await readAsset();
		expect(onlineAsset.length).toBeGreaterThan(0);
		network.goOffline();
		expect(await readAsset()).toBe(onlineAsset);
		const reachable = await page.evaluate(
			async (paths) =>
				Promise.all(
					paths.map(async (path) => {
						try {
							await fetch(path, { cache: 'no-store' });
							return true;
						} catch {
							return false;
						}
					})
				),
			dynamicPaths
		);
		expect(reachable).toEqual([false, false, false]);
		const offlinePage = await context.newPage();
		await expect(offlinePage.goto(`${network.url}/today`)).rejects.toThrow();
		await offlinePage.close();
	} finally {
		await network.close();
	}
});

test('worker updates wait for old clients and remove only obsolete app caches', async ({
	page,
	context,
	browserName
}) => {
	test.skip(
		browserName !== 'chromium',
		'Playwright exposes service worker targets only in Chromium.'
	);
	await page.goto('/today');
	await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
	await page.reload();
	await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
	const currentScript = await page.evaluate(() => navigator.serviceWorker.controller!.scriptURL);
	const currentCaches = await page.evaluate(async () =>
		(await caches.keys()).filter((name) => name.startsWith('someplice-'))
	);
	const nextScript = `${currentScript}?e2e-update`;
	const workerCreated = context.waitForEvent('serviceworker', {
		predicate: (worker) => worker.url() === nextScript
	});
	await page.evaluate(async (url) => {
		await (
			await caches.open('someplice-obsolete-version')
		).put('/obsolete.js', new Response('old'));
		await (await caches.open('unrelated-app')).put('/unrelated.js', new Response('keep'));
		// A distinct script URL exercises an update with the production worker, without a second build.
		await navigator.serviceWorker.register(url);
	}, nextScript);
	const nextWorker = await workerCreated;
	await expect
		.poll(() =>
			page.evaluate(
				async () => (await navigator.serviceWorker.getRegistration())?.waiting?.scriptURL
			)
		)
		.toBe(nextScript);
	expect(await page.evaluate(() => navigator.serviceWorker.controller!.scriptURL)).toBe(
		currentScript
	);
	expect(await page.evaluate(() => caches.keys())).toContain('someplice-obsolete-version');
	await page.close();
	await expect
		.poll(() => nextWorker.evaluate(() => caches.keys()))
		.not.toContain('someplice-obsolete-version');
	const remaining = await nextWorker.evaluate(() => caches.keys());
	expect(remaining).toContain('unrelated-app');
	expect(remaining.filter((name) => name.startsWith('someplice-'))).toEqual(currentCaches);
	const nextPage = await context.newPage();
	await nextPage.goto('/manifest.webmanifest');
	await expect
		.poll(() => nextPage.evaluate(() => navigator.serviceWorker.controller?.scriptURL))
		.toBe(nextScript);
});

test('NotDones is server rendered and hydrates persisted skips without a client history request', async ({
	page,
	browser,
	baseURL
}) => {
	const today = dateKeyInZone('UTC');
	const yesterday = previousDateKey(today);
	const db = openTestDb();
	try {
		db.prepare(
			"INSERT INTO user_settings(userId,key,value) VALUES('default','timezone','UTC')"
		).run();
		db.prepare(
			"INSERT INTO goals(id,userId,active,orderNumber,title,color) VALUES(1,'default',1,1,'Learning','navy')"
		).run();
		db.prepare(
			"INSERT INTO intentions(userId,goalId,orderNumber,status,text,day,date) VALUES('default',1,1,'not_today','Deferred recovery',?,?)"
		).run(yesterday, `${yesterday}T12:00:00.000Z`);
		db.prepare(
			"INSERT INTO intentions(userId,goalId,orderNumber,status,text,day,date) VALUES('default',1,2,'pending','Unfinished recovery',?,?)"
		).run(yesterday, `${yesterday}T12:00:00.000Z`);
		db.prepare("INSERT INTO outcomes(userId,date,reviewed) VALUES('default',?,1)").run(yesterday);
	} finally {
		db.close();
	}
	const serverContext = await browser.newContext({ javaScriptEnabled: false });
	try {
		const serverPage = await serverContext.newPage();
		await serverPage.goto(`${baseURL}/today`);
		await expect(
			serverPage.getByRole('button', { name: 'Add to today: Deferred recovery' })
		).toBeVisible();
		await expect(
			serverPage.getByRole('button', { name: 'Add to today: Unfinished recovery' })
		).toBeVisible();
	} finally {
		await serverContext.close();
	}
	const historyRequests: string[] = [];
	const hydrationErrors: string[] = [];
	page.on('request', (request) => {
		if (/\/api\/rpc\/intentions\/list(?:\?|$)/.test(request.url()))
			historyRequests.push(request.url());
	});
	page.on('console', (message) => {
		if (/hydration/i.test(message.text())) hydrationErrors.push(message.text());
	});
	page.on('pageerror', (error) => hydrationErrors.push(error.message));
	await page.goto('/today');
	await page.getByRole('button', { name: 'Skip today: Deferred recovery' }).click();
	await expect(page.getByRole('button', { name: 'Add to today: Deferred recovery' })).toHaveCount(
		0
	);
	await page.reload();
	await expect(page.getByRole('button', { name: 'Add to today: Deferred recovery' })).toHaveCount(
		0
	);
	await expect(
		page.getByRole('button', { name: 'Add to today: Unfinished recovery' })
	).toBeVisible();
	expect(historyRequests).toEqual([]);
	expect(hydrationErrors).toEqual([]);
});

test('Tomorrow drafts save via Shift+I, survive adding today items, and prefill the next empty day', async ({
	page
}) => {
	const today = new Date().toISOString().slice(0, 10);
	const db = openTestDb();
	try {
		db.prepare(
			"INSERT INTO user_settings(userId,key,value) VALUES('default','timezone','UTC') ON CONFLICT(userId,key) DO UPDATE SET value='UTC'"
		).run();
		db.prepare(
			"INSERT INTO goals(id,userId,active,orderNumber,title,color) VALUES(1,'default',1,1,'Ship','navy')"
		).run();
		db.prepare(
			"INSERT INTO intentions(id,userId,goalId,orderNumber,status,text,day,date) VALUES(1,'default',1,1,'pending','Existing today item',?,?)"
		).run(today, `${today}T12:00:00.000Z`);
	} finally {
		db.close();
	}

	await page.goto('/today');
	await page.waitForLoadState('networkidle');
	await page.keyboard.press('Shift+KeyI');
	const draftPanel = page.getByRole('region', { name: 'Draft intentions for tomorrow' });
	await expect(draftPanel).toBeVisible();

	const draftEditor = draftPanel.locator('.goal__editor__textarea');
	await draftEditor.fill('1) Tomorrow task');
	await draftPanel.getByRole('button', { name: 'Save draft', exact: true }).click();
	await expect(draftPanel.getByRole('status')).toHaveText('Draft saved for tomorrow.');

	await page.reload();
	const draftToggle = page.getByRole('button', { name: /Draft for .*\b1\b/ });
	await expect(draftToggle).toBeVisible();

	// Adding an item to today's already-set list must preserve tomorrow's draft
	await page.getByRole('button', { name: /Add more .* intentions/ }).click();
	const todayEditor = page.locator('.goal__editor__textarea').first();
	await todayEditor.fill('1) Second today item');
	await page.getByRole('button', { name: /Set .* intentions/ }).click();
	await expect(page.getByRole('button', { name: '1) Second today item' })).toBeVisible();
	await expect(draftToggle).toBeVisible();

	// Simulate starting a fresh empty day: draft prefills the editor without auto-committing
	const db2 = openTestDb();
	try {
		db2.prepare('DELETE FROM intentions').run();
	} finally {
		db2.close();
	}
	await page.reload();
	await expect(
		page.getByText('Prefilled from your draft for today — review or edit before setting.')
	).toBeVisible();
	await expect(page.locator('.goal__editor__textarea')).toHaveValue('1) Tomorrow task');
	await page.getByRole('button', { name: /Set .* intentions/ }).click();
	await expect(page.getByRole('button', { name: '1) Tomorrow task' })).toBeVisible();

	const db3 = openTestDb();
	try {
		expect(db3.prepare('SELECT COUNT(*) AS count FROM intention_drafts').get()).toEqual({
			count: 0
		});
	} finally {
		db3.close();
	}
});

test('Settings dayStartHour persists across reload', async ({ page }) => {
	await page.goto('/settings');
	await page.locator('#timezone-input').fill('UTC');
	await page.locator('#day-start-select').selectOption('5');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Saved UTC' })).toContainText(
		'day starts at 5:00 AM.'
	);

	await page.reload();
	await expect(page.locator('#day-start-select')).toHaveValue('5');
});

test('Waves 1-3 layout fits all viewports, supports shortcuts modal, hide done, Goals grid, and Journey matrix', async ({
	page
}) => {
	const today = dateKeyInZone('UTC');
	const yesterday = previousDateKey(today);
	const db = openTestDb();
	try {
		db.prepare(
			"INSERT INTO user_settings(userId,key,value) VALUES('default','timezone','UTC') ON CONFLICT(userId,key) DO UPDATE SET value='UTC'"
		).run();
		db.prepare(
			"INSERT INTO goals(id,userId,active,orderNumber,title,color) VALUES(1,'default',1,1,'Ship v0.8','navy'),(2,'default',1,2,'Health','green')"
		).run();
		db.prepare(
			"INSERT INTO goal_logs(goalId,type,date,orderNumber) VALUES(1,'start',?,1),(2,'start',?,2)"
		).run(`${yesterday}T00:00:00.000Z`, `${yesterday}T00:00:00.000Z`);
		db.prepare(
			"INSERT INTO priorities(goalId,text,createdAt) VALUES(1,'Finalize UX overhaul',?)"
		).run(`${yesterday}T00:00:00.000Z`);
		db.prepare(
			"INSERT INTO intentions(id,userId,goalId,orderNumber,status,text,day,date) VALUES(1,'default',1,1,'done','Review screenshots',?,?),(2,'default',2,2,'pending','Evening walk',?,?),(3,'default',1,1,'done','Draft plan',?,?)"
		).run(
			today,
			`${today}T12:00:00.000Z`,
			today,
			`${today}T12:00:00.000Z`,
			yesterday,
			`${yesterday}T12:00:00.000Z`
		);
		db.prepare("INSERT INTO outcomes(id,userId,date,reviewed) VALUES(1,'default',?,1)").run(
			yesterday
		);
		db.prepare(
			"INSERT INTO outcome_verdicts(outcomeId,goalId,verdict,note) VALUES(1,1,'enough','Good progress')"
		).run();
	} finally {
		db.close();
	}

	for (const viewport of [
		{ width: 320, height: 720 },
		{ width: 390, height: 844 },
		{ width: 1024, height: 768 },
		{ width: 1280, height: 800 },
		{ width: 1440, height: 900 }
	]) {
		await page.setViewportSize(viewport);
		for (const route of ['/today', '/today?view=focus', '/goals', '/journey', '/settings']) {
			await page.goto(route);
			const overflow = await page.evaluate(
				() => document.documentElement.scrollWidth - window.innerWidth
			);
			expect(
				overflow,
				`${route} at ${viewport.width}x${viewport.height} should not overflow horizontally`
			).toBeLessThanOrEqual(0);
		}
	}

	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto('/today');
	await page.waitForLoadState('networkidle');
	await expect(page.getByRole('button', { name: '1) Review screenshots' })).toBeVisible();
	await page.keyboard.press('v');
	await expect(page.getByRole('button', { name: '1) Review screenshots' })).toHaveCount(0);
	await page.keyboard.press('v');
	await expect(page.getByRole('button', { name: '1) Review screenshots' })).toBeVisible();

	await page.keyboard.press('Shift+Slash');
	const shortcuts = page.getByRole('dialog').filter({ hasText: 'Keyboard shortcuts' });
	await expect(shortcuts).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(shortcuts).toHaveCount(0);

	await page.keyboard.press('g');
	await page.keyboard.press('f');
	await expect(page).toHaveURL('/today?view=focus');
	expect(await page.evaluate(() => localStorage.getItem('someplice:zenMode'))).toBeNull();

	await page.goto('/goals');
	await expect(page.locator('#goals-list-container')).toHaveCSS('grid-template-columns', /\S+ \S+/);
	await page.getByRole('button', { name: 'Enable renumber goals' }).click();
	await expect(page.locator('#goals-list-container')).not.toHaveCSS(
		'grid-template-columns',
		/\S+ \S+/
	);

	await page.goto('/journey');
	await expect(
		page.getByRole('region', { name: 'Overview of daily progress by goal' })
	).toBeVisible();
	await page
		.getByRole('group', { name: 'Filter Journey by goal' })
		.getByRole('button', { name: /Ship v0\.8/ })
		.click();
	await expect(page.getByText('Showing 2 days matching selected goals')).toBeVisible();
});
