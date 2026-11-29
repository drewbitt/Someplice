import { beforeEach, vi } from 'vite-plus/test';
import type { Goal, Intention } from '#lib/trpc/types.js';
import '../../app.css';

export const api = {
	goalLogs: vi.fn(),
	journeyPage: vi.fn(),
	journeyDay: vi.fn(),
	deleteGoal: vi.fn(),
	editGoals: vi.fn(),
	addGoal: vi.fn(),
	listGoals: vi.fn(),
	list: vi.fn(),
	goalsOnDate: vi.fn(),
	priorities: vi.fn(),
	saveReview: vi.fn(),
	savePriority: vi.fn(),
	setStatus: vi.fn(),
	setCompletion: vi.fn(),
	reorder: vi.fn(),
	updateIntentions: vi.fn(),
	refresh: vi.fn(),
	invalidate: vi.fn()
};
export const navigation = {
	refreshAll: api.refresh,
	invalidate: api.invalidate,
	beforeNavigate: vi.fn()
};
export const client = {
	goal_logs: { getAllForGoal: { query: api.goalLogs } },
	journey: { page: { query: api.journeyPage }, day: { query: api.journeyDay } },
	goals: {
		add: { mutate: api.addGoal },
		list: { query: api.listGoals },
		delete: { mutate: api.deleteGoal },
		edit: { mutate: api.editGoals },
		listGoalsOnDate: { query: api.goalsOnDate }
	},
	intentions: {
		list: { query: api.list },
		setStatus: { mutate: api.setStatus },
		setCompletion: { mutate: api.setCompletion },
		reorder: { mutate: api.reorder },
		updateIntentions: { mutate: api.updateIntentions }
	},
	priorities: { list: { query: api.priorities }, upsert: { mutate: api.savePriority } },
	outcomes: { saveReview: { mutate: api.saveReview } }
};

export const goal: Goal = {
	id: 1,
	active: 1,
	orderNumber: 1,
	title: 'Read',
	description: '',
	color: 'navy'
};
export const intention: Intention = {
	id: 1,
	goalId: 1,
	orderNumber: 1,
	text: 'Read a chapter',
	status: 'pending',
	subIntentionQualifier: null,
	date: '2026-10-01T12:00:00.000Z'
};

beforeEach(() => {
	vi.resetAllMocks();
	api.goalLogs.mockResolvedValue([]);
	api.journeyPage.mockResolvedValue({ hasMore: false });
	api.journeyDay.mockResolvedValue({
		intentionsByDate: {},
		goalsByDate: {},
		outcomes: [],
		verdicts: [],
		completedPriorities: []
	});
	api.deleteGoal.mockRejectedValue(new Error('Offline'));
	api.editGoals.mockResolvedValue([goal]);
	api.addGoal.mockResolvedValue({ id: 2 });
	api.listGoals.mockResolvedValue([goal]);
	api.list.mockResolvedValue([]);
	api.goalsOnDate.mockImplementation(({ active }) => Promise.resolve(active === 0 ? [] : [goal]));
	api.priorities.mockResolvedValue([]);
	api.saveReview.mockResolvedValue({ id: 1 });
	api.savePriority.mockResolvedValue({ id: 1 });
	api.refresh.mockResolvedValue(undefined);
	api.invalidate.mockResolvedValue(undefined);
});
