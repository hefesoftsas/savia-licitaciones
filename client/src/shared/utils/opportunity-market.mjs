export const opportunityDatasets = {
  CO: ['secop-ii', 'contratos', 'secop-i'],
  ES: ['placsp', 'ted'],
};

export function marketForOpportunityDataset(dataset) {
  if (opportunityDatasets.CO.includes(dataset)) return 'CO';
  if (opportunityDatasets.ES.includes(dataset)) return 'ES';
  return undefined;
}
