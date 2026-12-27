import { expect, openTestDb, resetTestDb, test } from './fixtures';

test.beforeEach(() => {
	resetTestDb();
	const db = openTestDb();
	try {
		db.prepare(
			"INSERT INTO goals(id,userId,active,orderNumber,title,color) VALUES(1,'default',1,1,'Read','navy')"
		).run();
		const today = new Date().toISOString().slice(0, 10);
		db.prepare(
			"INSERT INTO intentions(id,userId,goalId,orderNumber,status,text,day,date) VALUES(1,'default',1,1,'pending','Read a chapter',?,?)"
		).run(today, `${today}T12:00:00.000Z`);
	} finally {
		db.close();
	}
});

test('Pomodoro survives navigation/reload and reconciles expiration across tabs once', async ({
	page,
	context
}) => {
	await page.setViewportSize({ width: 320, height: 720 });
	await page.goto('/today');
	const nav = page.getByRole('banner').getByRole('navigation');
	await expect(nav.getByRole('link', { name: 'Journey' })).toBeVisible();
	expect(
		await nav.evaluate((menu) => {
			const { top, bottom, left, right } = menu.getBoundingClientRect();
			return [...menu.querySelectorAll('a')].every((link) => {
				const bounds = link.getBoundingClientRect();
				return (
					bounds.top >= top &&
					bounds.bottom <= bottom &&
					bounds.left >= left &&
					bounds.right <= right
				);
			});
		})
	).toBe(true);
	await expect(
		page.getByRole('button', { name: 'Start Pomodoro · 25m' })
	).toHaveAccessibleDescription('Work on Read a chapter · Read');
	await expect(page.getByRole('combobox', { name: 'Work on' })).toHaveCount(0);
	await page.getByRole('button', { name: 'Timer settings' }).click();
	await expect(page.getByRole('combobox', { name: 'Work on' })).toHaveValue('1');
	await page.getByRole('spinbutton', { name: 'Pomodoro minutes' }).fill('1');
	await page.getByRole('button', { name: 'Apply' }).click();
	await page.getByRole('button', { name: 'Start Pomodoro · 1m' }).click();
	await expect(page.getByRole('timer')).toBeVisible();
	await page.getByRole('link', { name: 'Open Focus timer' }).click();
	await expect(page).toHaveURL('/today?view=focus');
	await expect(page.getByRole('heading', { name: 'Read a chapter' })).toBeVisible();
	await page.getByRole('link', { name: 'Goals', exact: true }).click();
	await expect(page.getByRole('region', { name: 'Pomodoro', exact: true })).toHaveText(
		/Read a chapter/
	);
	await page.reload();
	await expect(page.getByRole('timer')).toBeVisible();
	const other = await context.newPage();
	await other.goto('/today');
	await expect(other.getByRole('timer')).toBeVisible();
	await other.getByRole('button', { name: 'Cancel Pomodoro', exact: true }).click();
	await other.getByRole('dialog').getByRole('button', { name: 'Keep working' }).click();
	await expect(other.getByRole('timer')).toBeVisible();
	const db = openTestDb();
	try {
		db.prepare("UPDATE focus_sessions SET startedAt=?, lastStartedAt=? WHERE status='running'").run(
			Date.now() - 61_000,
			Date.now() - 61_000
		);
	} finally {
		db.close();
	}
	await Promise.all([page.reload(), other.reload()]);
	await other.setViewportSize({ width: 390, height: 844 });
	await expect(other.getByRole('button', { name: 'Take break · 5m' })).toBeVisible();
	const row = other.getByRole('listitem', { name: '1) Read a chapter' });
	await expect(row).toContainText('1 Pomodoro · 01:00');
	await other.getByRole('link', { name: 'Open Focus timer' }).click();
	await expect(other.getByText('1 Pomodoro · 1 min recorded today')).toBeVisible();
	await other.getByRole('button', { name: 'Change intention' }).click();
	await other.getByRole('combobox', { name: 'Credit to' }).selectOption('');
	await other.getByRole('button', { name: 'Save assignment' }).click();
	await other.getByRole('link', { name: 'Plan', exact: true }).click();
	await expect(row).not.toContainText('1 Pomodoro');
	await other.getByRole('link', { name: 'Open Focus timer' }).click();
	await other.getByRole('button', { name: 'Assign focus time' }).click();
	await other.getByRole('combobox', { name: 'Credit to' }).selectOption('1');
	await other.getByRole('button', { name: 'Save assignment' }).click();
	await other.getByRole('link', { name: 'Plan', exact: true }).click();
	await expect(row).toContainText('1 Pomodoro · 01:00');
	const check = openTestDb();
	try {
		expect(check.prepare('SELECT status, elapsedSeconds FROM focus_sessions').all()).toEqual([
			{ status: 'completed', elapsedSeconds: 60 }
		]);
		expect(check.prepare('SELECT status FROM intentions WHERE id=1').get()).toEqual({
			status: 'pending'
		});
	} finally {
		check.close();
	}
	await other.getByRole('button', { name: 'Take break · 5m' }).click();
	await expect(other.getByRole('region', { name: 'Break', exact: true })).toBeVisible();
	await other.getByRole('link', { name: 'Open Focus timer' }).click();
	await other.getByText("Today's sessions", { exact: true }).click();
	await expect(other.getByRole('button', { name: 'Change intention' })).toBeVisible();
	await other.getByRole('button', { name: 'Skip break' }).click();
	await other.getByRole('combobox', { name: 'Work on' }).selectOption('1');
	await expect(other.getByRole('button', { name: 'Start Pomodoro · 1m' })).toBeEnabled();
	await other.close();
});

test('Break options stays anchored without shifting Timer settings', async ({ page }) => {
	for (const width of [390, 559, 560, 1280]) {
		await page.setViewportSize({ width, height: 844 });
		await page.goto('/today?view=focus');
		const trigger = page.locator('summary', { hasText: 'Break options' });
		const settings = page.getByRole('button', { name: 'Timer settings', exact: true });
		const before = await settings.boundingBox();
		expect(before).not.toBeNull();

		await trigger.click();
		const longBreak = page.getByRole('button', { name: 'Start long break · 20m', exact: true });
		await expect(longBreak).toBeVisible();
		const after = await settings.boundingBox();
		const triggerBox = await trigger.boundingBox();
		const longBreakBox = await longBreak.boundingBox();

		expect(after?.x, `Timer settings x at ${width}px`).toBe(before!.x);
		if (width >= 560) expect(after?.y, `Timer settings y at ${width}px`).toBe(before!.y);
		expect(longBreakBox?.x, `Long break alignment at ${width}px`).toBe(triggerBox?.x);
		expect(longBreakBox?.height, `Long break matches trigger height at ${width}px`).toBe(
			triggerBox?.height
		);
		const overlaps =
			after &&
			longBreakBox &&
			after.x < longBreakBox.x + longBreakBox.width &&
			after.x + after.width > longBreakBox.x &&
			after.y < longBreakBox.y + longBreakBox.height &&
			after.y + after.height > longBreakBox.y;
		expect(overlaps, `Break option overlaps Timer settings at ${width}px`).toBe(false);
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
			`Horizontal overflow at ${width}px`
		).toBeLessThanOrEqual(0);
	}
});

test('hourglass saves partial time, excludes its pause and restores persisted preferences', async ({
	page
}) => {
	await page.goto('/today');
	await page.getByRole('button', { name: 'Timer settings' }).click();
	await page.getByRole('combobox', { name: 'Mode' }).selectOption('hourglass');
	await page.getByRole('spinbutton', { name: 'Hourglass minutes' }).fill('12');
	await page.getByRole('button', { name: 'Apply' }).click();
	await page.getByRole('button', { name: 'Start Hourglass · 12m' }).click();
	await expect(page.getByRole('timer')).toBeVisible();
	const db = openTestDb();
	try {
		db.prepare("UPDATE focus_sessions SET lastStartedAt=? WHERE status='running'").run(
			Date.now() - 120_000
		);
	} finally {
		db.close();
	}
	await page.getByRole('button', { name: 'Pause', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
	const paused = await page.getByRole('timer').textContent();
	await page.reload();
	await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
	await expect(page.getByRole('timer')).toHaveText(paused!);
	await page.getByRole('button', { name: 'Save & stop' }).click();
	await page.getByRole('link', { name: 'Open Focus timer' }).click();
	await expect(page.getByText('0 Pomodoros · 2 min recorded today')).toBeVisible();
	await page.reload();
	await page.getByRole('button', { name: 'Timer settings' }).click();
	await page.getByRole('combobox', { name: 'Mode' }).selectOption('hourglass');
	await page.getByRole('button', { name: 'Apply' }).click();
	await page.getByRole('combobox', { name: 'Work on' }).selectOption('1');
	await expect(page.getByRole('button', { name: 'Start Hourglass · 12m' })).toBeEnabled();
	await page.getByText("Today's sessions", { exact: true }).click();
	await expect(page.getByRole('region', { name: 'Focus timer' }).getByRole('list')).toHaveText(
		/Read a chapter.*Hourglass.*02:0/
	);
});

test('Focus starts with an explicit choice and returns to it after completing or deferring work', async ({
	page
}) => {
	const db = openTestDb();
	try {
		const today = new Date().toISOString().slice(0, 10);
		db.prepare(
			"INSERT INTO intentions(id,userId,goalId,orderNumber,status,text,day,date) VALUES(2,'default',1,2,'pending','Write a summary',?,?)"
		).run(today, `${today}T12:00:00.000Z`);
	} finally {
		db.close();
	}
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/today');
	await page.getByRole('link', { name: 'Focus', exact: true }).click();
	await expect(page.getByRole('listitem', { name: '1) Read a chapter' })).toHaveCount(0);
	const picker = page.getByRole('combobox', { name: 'Work on' });
	const start = page.getByRole('button', { name: 'Start Pomodoro · 25m' });
	await expect(picker).toHaveValue('');
	await expect(start).toHaveCount(0);
	await picker.selectOption('2');
	await expect(page.getByRole('heading', { name: 'Write a summary' })).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(start).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(page.getByRole('timer')).toBeVisible();
	await page.getByRole('button', { name: 'Mark done' }).click();
	await expect(page.getByRole('button', { name: 'Mark done' })).toHaveCount(0);
	await expect(page.getByRole('timer')).toBeVisible();
	await page.getByRole('button', { name: 'Cancel Pomodoro' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Cancel Pomodoro' }).click();
	await expect(page.getByRole('heading', { name: 'What will you focus on?' })).toBeVisible();
	await expect(picker).toHaveValue('');
	await picker.selectOption('1');
	await page.getByRole('button', { name: 'Not today' }).click();
	await expect(page.getByRole('heading', { name: 'What will you focus on?' })).toBeVisible();
	await expect(picker).toHaveCount(0);
	await page.getByRole('link', { name: 'Plan', exact: true }).click();
	await expect(page.getByRole('button', { name: '1) Write a summary' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await expect(page.getByRole('button', { name: '-1) Read a chapter' })).toBeVisible();
});

test('Focus can add a next action and bring forward an unfinished intention', async ({ page }) => {
	const db = openTestDb();
	try {
		const yesterdayDate = new Date(Date.now() - 86_400_000).toISOString();
		db.prepare(
			"INSERT INTO intentions(id,userId,goalId,orderNumber,status,text,day,date) VALUES(2,'default',1,1,'not_today','Outline a review',?,?)"
		).run(yesterdayDate.slice(0, 10), yesterdayDate);
	} finally {
		db.close();
	}
	await page.goto('/today?view=focus');
	await page.getByText('New intention', { exact: true }).click();
	await page.getByRole('textbox', { name: 'Next action' }).fill('Write the first paragraph');
	await page.getByRole('button', { name: 'Add intention' }).click();
	await expect(page.getByRole('heading', { name: 'Write the first paragraph' })).toBeVisible();
	await page.getByRole('button', { name: 'Choose another' }).click();
	await page.getByRole('button', { name: /NotDones/ }).click();
	await page.getByRole('button', { name: 'Add to today: Outline a review' }).click();
	await expect(page.getByRole('textbox', { name: 'Next action' })).toHaveValue('Outline a review');
	await page.getByRole('button', { name: 'Add intention' }).click();
	await expect(page.getByRole('heading', { name: 'Outline a review' })).toBeVisible();
	await page.getByRole('button', { name: 'Start Pomodoro · 25m' }).click();
	await expect(page.getByRole('timer')).toBeVisible();
	const check = openTestDb();
	try {
		expect(
			check.prepare('SELECT status, text FROM intentions WHERE id > 2 ORDER BY id').all()
		).toEqual([
			{ status: 'pending', text: 'Write the first paragraph' },
			{ status: 'pending', text: 'Outline a review' }
		]);
		expect(
			check.prepare("SELECT intentionText FROM focus_sessions WHERE status='running'").get()
		).toEqual({ intentionText: 'Outline a review' });
	} finally {
		check.close();
	}
});

test('the legacy Focus link renders only Focus and preserves the Plan draft on return', async ({
	page,
	request
}) => {
	const initial = await request.get('/today?view=focus');
	expect(initial.ok()).toBe(true);
	const html = await initial.text();
	expect(html).toContain('Someplice - Focus');
	expect(html).not.toContain('intentions for today');

	await page.goto('/today');
	await page.getByRole('button', { name: /^Add more/ }).click();
	const editor = page.getByRole('textbox', { name: 'Daily intentions' });
	await editor.fill('1) Keep this Plan draft');
	await page.getByRole('link', { name: 'Focus', exact: true }).click();
	await expect(page).toHaveURL('/today?view=focus');
	await expect(page.getByRole('heading', { name: 'What will you focus on?' })).toBeVisible();
	await expect(editor).toHaveCount(0);
	await page.getByRole('combobox', { name: 'Work on' }).selectOption('1');
	await page.getByRole('link', { name: 'Plan', exact: true }).click();
	await expect(editor).toHaveValue('1) Keep this Plan draft');
	await page.getByRole('link', { name: 'Focus', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Read a chapter' })).toBeVisible();
});

test('Focus can add an intention completed in another tab', async ({ page, context }) => {
	await page.goto('/today?view=focus');
	const picker = page.getByRole('combobox', { name: 'Work on' });
	await expect(picker.getByRole('option', { name: 'Read a chapter · Read' })).toBeAttached();

	const other = await context.newPage();
	try {
		await other.goto('/today');
		const checkbox = other.getByRole('checkbox', { name: '1) Read a chapter' });
		await checkbox.click();
		await expect(checkbox).toBeChecked();

		await page.evaluate(() => window.dispatchEvent(new Event('online')));
		await expect(picker).toHaveCount(0);
		await page.getByText('New intention', { exact: true }).click();
		await page.getByRole('textbox', { name: 'Next action' }).fill('Read a chapter');
		await page.getByRole('button', { name: 'Add intention' }).click();
		await expect(page.getByRole('heading', { name: 'Read a chapter', exact: true })).toBeVisible();

		using db = openTestDb();
		expect(
			db.prepare("SELECT status FROM intentions WHERE text='Read a chapter' ORDER BY id").all()
		).toEqual([{ status: 'done' }, { status: 'pending' }]);
	} finally {
		await other.close();
	}
});
