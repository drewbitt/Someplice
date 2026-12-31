import { expect, test, vi } from 'vite-plus/test';
import { render } from 'vitest-browser-svelte';
import type { Priority } from '#lib/orpc/types.js';
import { api, goal, intention } from '../browser-fixtures.js';
import JourneyPage from '../../../routes/journey/+page.svelte';

vi.mock('$app/navigation', () =>
	import('../browser-fixtures.js').then(({ navigation }) => navigation)
);
vi.mock('#lib/orpc/client.js', () =>
	import('../browser-fixtures.js').then(({ client }) => ({ orpc: () => client }))
);

test.each([0, 1])(
	'priority save from day %i updates all days and preserves drafts across server refreshes',
	async (priorityDay) => {
		const dates = ['2026-10-02', '2026-10-01'];
		const data = {
			goals: [goal],
			goalsByDate: Object.fromEntries(dates.map((date) => [date, [goal]])),
			intentionsByDate: Object.fromEntries(
				dates.map((date, index) => [
					date,
					[
						{
							...intention,
							id: index + 1,
							date: `${date}T12:00:00.000Z`
						}
					]
				])
			),
			outcomes: dates.map((date, index) => ({ id: index + 1, date, reviewed: 1 })),
			verdicts: [],
			priorities: [] as Priority[],
			completedPriorities: [],
			focusByDate: {},
			hasMore: false,
			oldestLoadedDate: dates[1]
		};
		const priority: Priority = {
			id: 1,
			goalId: 1,
			text: 'Read a book',
			createdAt: intention.date,
			checkInDate: null,
			completedAt: null,
			description: null,
			reflection: null
		};
		api.priorities.mockResolvedValue([priority]);
		const screen = await render(JourneyPage, { data });
		const days = screen.getByRole('group', { name: 'List of Outcomes for the day' });
		const editedDay = days.nth(0);
		const otherDay = days.nth(1);
		await editedDay.getByRole('checkbox', { name: intention.text }).click();
		await editedDay.getByRole('button', { name: 'yes', exact: true }).click();
		await editedDay.getByRole('button', { name: 'Add another outcome not already listed' }).click();
		await editedDay.getByPlaceholder('What did you do?').fill('Unsaved outcome');
		await days
			.nth(priorityDay)
			.getByRole('button', { name: /new top priority/ })
			.click();
		await screen.getByLabelText('Top priority').fill(priority.text);
		await screen.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
		for (const day of [editedDay, otherDay]) {
			await expect.element(day.getByText('1 : Read a book', { exact: true })).toBeVisible();
		}
		expect(api.refresh).not.toHaveBeenCalled();
		expect(api.invalidate).not.toHaveBeenCalled();
		await expect.element(editedDay.getByRole('checkbox', { name: intention.text })).toBeChecked();
		await expect
			.element(editedDay.getByRole('button', { name: 'yes', exact: true }))
			.toHaveClass('btn-active');
		await expect
			.element(editedDay.getByPlaceholder('What did you do?'))
			.toHaveValue('Unsaved outcome');
		await screen.rerender({
			data: { ...data, priorities: [{ ...priority, text: 'Updated elsewhere' }] }
		});
		for (const day of [editedDay, otherDay]) {
			await expect.element(day.getByText('1 : Updated elsewhere', { exact: true })).toBeVisible();
		}
		await screen.rerender({ data: { ...data, priorities: [] } });
		await expect.element(otherDay.getByRole('button', { name: /new top priority/ })).toBeVisible();
		await expect
			.element(editedDay.getByPlaceholder('What did you do?'))
			.toHaveValue('Unsaved outcome');
		await editedDay.getByRole('button', { name: 'Save', exact: true }).click();
		await expect.poll(() => api.invalidate.mock.calls).toEqual([['app:journey']]);
		expect(api.journeyDay).not.toHaveBeenCalled();
		expect(api.saveReview).toHaveBeenCalledWith(
			expect.objectContaining({
				statuses: [{ intentionId: 1, status: 'done' }],
				newIntentions: [expect.objectContaining({ text: 'Unsaved outcome' })],
				verdictEdits: [{ goalId: 1, verdict: 'enough', note: null }]
			})
		);
	}
);

test('Journey shows archived history even without any active goals', async () => {
	const date = '2026-10-01';
	const screen = await render(JourneyPage, {
		data: {
			goals: [],
			goalsByDate: { [date]: [{ ...goal, active: 0 }] },
			intentionsByDate: { [date]: [intention] },
			outcomes: [{ id: 1, date, reviewed: 1 }],
			verdicts: [],
			priorities: [],
			completedPriorities: [],
			focusByDate: {
				[date]: [
					{
						id: 'work',
						kind: 'hourglass',
						intentionText: 'Former intention',
						elapsedSeconds: 360,
						goalId: 1
					}
				]
			},
			hasMore: false,
			oldestLoadedDate: date
		}
	});
	await expect.element(screen.getByText(intention.text, { exact: true })).toBeVisible();
	await screen.getByText('06:00 focus time', { exact: true }).click();
	await expect.element(screen.getByText('Hourglass · Former intention')).toBeVisible();
	await expect
		.element(screen.getByText('Begin your Journey by adding goals and intentions.'))
		.not.toBeInTheDocument();
});

test('Journey overview matrix renders verdicts and filters days by selected goal', async () => {
	const secondGoal = { ...goal, id: 2, orderNumber: 2, title: 'Write', color: 'green' };
	const screen = await render(JourneyPage, {
		data: {
			goals: [goal, secondGoal],
			goalsByDate: {
				'2026-10-02': [goal, secondGoal],
				'2026-10-01': [goal, secondGoal]
			},
			intentionsByDate: {
				'2026-10-02': [
					{
						...intention,
						id: 1,
						goalId: 1,
						status: 'done',
						date: '2026-10-02T12:00:00.000Z',
						text: 'Read day 2'
					}
				],
				'2026-10-01': [
					{
						...intention,
						id: 2,
						goalId: 2,
						status: 'pending',
						date: '2026-10-01T12:00:00.000Z',
						text: 'Write day 1'
					}
				]
			},
			outcomes: [
				{ id: 1, date: '2026-10-02', reviewed: 1 },
				{ id: 2, date: '2026-10-01', reviewed: 1 }
			],
			verdicts: [{ id: 1, outcomeId: 1, goalId: 1, verdict: 'enough', note: 'Solid' }],
			priorities: [],
			completedPriorities: [],
			focusByDate: {
				'2026-10-02': [
					{
						id: 's1',
						kind: 'pomodoro',
						intentionText: 'Read day 2',
						elapsedSeconds: 1500,
						goalId: 1
					},
					{
						id: 's2',
						kind: 'pomodoro',
						intentionText: 'Write day 2',
						elapsedSeconds: 900,
						goalId: 2
					}
				]
			},
			hasMore: false,
			oldestLoadedDate: '2026-10-01'
		}
	});
	const matrix = screen.getByRole('region', { name: 'Overview of daily progress by goal' });
	await expect.element(matrix).toBeVisible();
	await expect.element(matrix.getByText('40m', { exact: true })).toBeVisible();
	await expect.element(screen.getByText(/Tinted = enough/)).toBeVisible();
	await expect
		.element(matrix.getByRole('button', { name: /Read.*enough.*1 of 1 done/ }))
		.toBeVisible();

	await matrix
		.getByRole('rowgroup', { name: 'Filter Journey by goal' })
		.getByRole('rowheader')
		.getByRole('button', { name: /Read/ })
		.click();
	await expect.element(screen.getByText('Showing 1 day matching selected goals')).toBeVisible();
	await expect.element(matrix.getByText('25m', { exact: true })).toBeVisible();
	await expect.element(screen.getByText('Read day 2', { exact: true })).toBeVisible();
	await expect.element(screen.getByText('Write day 1', { exact: true })).not.toBeInTheDocument();
	await expect.element(matrix.getByRole('button', { name: /10\/1/ })).toBeDisabled();
	await matrix.getByRole('button', { name: /10\/2/ }).click();
	await expect
		.element(screen.container.querySelector<HTMLHeadingElement>('#journey-day-2026-10-02 h2'))
		.toHaveFocus();

	await screen.getByRole('button', { name: 'Clear filter', exact: true }).click();
	await expect.element(matrix.getByText('40m', { exact: true })).toBeVisible();
	await expect.element(screen.getByText('Write day 1', { exact: true })).toBeVisible();
});
