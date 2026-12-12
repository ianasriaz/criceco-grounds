export interface CitySummary {
  id: number;
  geonamesId: number;
  name: string;
  qualifier: string | null;
  province: string;
  featuredRank: number | null;
}

export interface CityRepositoryPort {
  search(query?: string, limit?: number): Promise<CitySummary[]>;
  findById(id: number): Promise<CitySummary | null>;
}
