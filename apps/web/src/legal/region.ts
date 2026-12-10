const EU_REGIONS: Record<string, string> = {
  "europe-west1": "Belgium",
  "europe-west3": "Frankfurt, Germany",
  "europe-west4": "the Netherlands",
  "europe-north1": "Finland",
  "europe-west9": "Paris, France",
};

/** Names the Google Cloud region where the data is stored, for the legal pages. */
export function regionLabel(region: string): string {
  const place = EU_REGIONS[region];
  return place ? `${place} (Google Cloud ${region}), in the European Union` : `Google Cloud region ${region}`;
}
