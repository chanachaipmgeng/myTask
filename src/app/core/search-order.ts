export type SearchGroup = 'menus' | 'people' | 'tickets' | 'projects';

/** A ticket code or part of one: OP-74201, #74201, 742, rd-demo. */
const TICKET_CODE = /^(#?\d{2,}|[a-z]{2,4}-\w*)$/i;

/** Order of the result groups: with thousands of tickets, a page or a person would end up below the fold. */
export function searchGroupOrder(query: string): SearchGroup[] {
  return TICKET_CODE.test(query.trim())
    ? ['tickets', 'projects', 'people', 'menus']
    : ['menus', 'people', 'tickets', 'projects'];
}
