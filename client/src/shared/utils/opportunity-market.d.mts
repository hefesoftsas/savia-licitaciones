import type { SecopDataset } from '../types/secop';

export type OpportunityMarket = 'CO' | 'ES';
export const opportunityDatasets: Record<OpportunityMarket, readonly SecopDataset[]>;
export function marketForOpportunityDataset(dataset: string | null | undefined): OpportunityMarket | undefined;
