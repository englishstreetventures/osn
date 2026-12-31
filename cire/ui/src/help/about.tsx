/** What a ticket is about, in the reader's own words, not the keys the routes hold. */
export interface HelpAbout {
  readonly page: string;
  readonly subject?: string | undefined;
  readonly reason?: string | undefined;
}
