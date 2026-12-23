// Shared TanStack Query keys (single source of truth for invalidations)
export const QUERY_KEYS = {
  dashboard: ['dashboard'],
  candidates: ['candidates'],
  candidateStatusCounts: ['candidates', 'status-counts'],
  candidateFilteredCount: ['candidates', 'filtered-count'],
  candidateFeedbacks: ['candidate-feedbacks'],
  candidateInterviews: ['candidate-interviews'],
  scheduling: ['scheduling'],
  schedulingRounds: ['scheduling', 'rounds'],
  jobs: ['jobs'],
  panelists: ['panelists'],
};

export const IMPORT_INVALIDATION_KEYS = [
  QUERY_KEYS.dashboard,
  QUERY_KEYS.candidates,
  QUERY_KEYS.candidateStatusCounts,
  QUERY_KEYS.candidateFilteredCount,
  QUERY_KEYS.candidateFeedbacks,
  QUERY_KEYS.candidateInterviews,
  QUERY_KEYS.scheduling,
  QUERY_KEYS.schedulingRounds,
  QUERY_KEYS.jobs,
];
