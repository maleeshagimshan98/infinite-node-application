/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { Paginator } from './paginator';
import { PaginationException } from './pagination-exception';

describe('Paginator', () => {
  it('throws a PaginationException when the total is negative', () => {
    expect(() => new Paginator(1, -1, 10)).toThrow(PaginationException);
  });

  it('defaults to page 1, 10 results per page, offset 0 and no pages for a total of 0', () => {
    const paginator = new Paginator(1, 0);
    expect(paginator.getTotal()).toBe(0);
    expect(paginator.getResultsPerPage()).toBe(10);
    expect(paginator.getCurrentPage()).toBe(1);
    expect(paginator.getOffset()).toBe(0);
    expect(paginator.getPages()).toBe(0);
  });

  it('counts the pages from the total and the results per page', () => {
    const paginator = new Paginator(1, 25, 10);
    expect(paginator.getPages()).toBe(3);
  });

  it("moves to the page it is given, with that page's offset", () => {
    const paginator = new Paginator(1, 25, 10);
    paginator.setCurrentPage(2);
    expect(paginator.getCurrentPage()).toBe(2);
    expect(paginator.getOffset()).toBe(10);
  });

  it('throws a PaginationException when the current page is past the last page', () => {
    expect(() => new Paginator(4, 25, 10)).toThrow(PaginationException);
  });

  it('returns the total, the page count and the current page from getPageResult()', () => {
    const paginator = new Paginator(1, 25, 10);
    expect(paginator.getPageResult()).toEqual({
      total: 25,
      pages: 3,
      current: 1,
    });
  });

  it('resets to an empty first page', () => {
    const paginator = new Paginator(1, 25, 10);
    paginator.reset();
    expect(paginator.getTotal()).toBe(0);
    expect(paginator.getResultsPerPage()).toBe(10);
    expect(paginator.getCurrentPage()).toBe(1);
    expect(paginator.getOffset()).toBe(0);
    expect(paginator.getPages()).toBe(0);
  });

  // Additional edge cases
  it('has no pages when there are no results', () => {
    const paginator = new Paginator(1, 0);
    expect(paginator.getPages()).toBe(0);
  });

  it('has one page when the total equals the results per page', () => {
    const paginator = new Paginator(1, 10, 10);
    expect(paginator.getPages()).toBe(1);
  });

  it('computes the offset of a later page from the results per page', () => {
    const paginator = new Paginator(3, 100, 10);
    expect(paginator.getOffset()).toBe(20);
  });
});
