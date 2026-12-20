export type TravelMode = 'walking' | 'bike'

export interface Building {
  id: string
  name: string
  /** Short building code (for example "PE"), searchable. Present for buildings from the API. */
  code?: string
  /** Other name for the building, searchable. Present for buildings from the API. */
  altName?: string
}

export interface RouteRequest {
  /** null means "use the user's current location" */
  fromId: string | null
  toId: string
  mode: TravelMode
  ada: boolean
  avoidStreets: boolean
}
