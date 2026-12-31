import { arrayToCSV, CSVToArray, downloadCSV } from './util';

describe('arrayToCSV', () => {
  test('quotes every field and joins rows with newlines', () => {
    expect(
      arrayToCSV([
        ['Name', 'Catalog'],
        ['a', 'b'],
      ]),
    ).toBe('"Name","Catalog"\n"a","b"');
  });

  test('escapes quotes and keeps commas and newlines inside quoted fields', () => {
    expect(arrayToCSV([['say "hi"', 'a,b', 'line1\nline2']])).toBe('"say ""hi""","a,b","line1\nline2"');
  });

  test('writes null and undefined as empty fields', () => {
    expect(arrayToCSV([['x', null, undefined]])).toBe('"x","",""');
  });

  test('round-trips through CSVToArray', () => {
    const rows = [
      ['Name', 'Description'],
      ['item, one', 'has "quotes"'],
      ['item-two', 'plain'],
    ];
    expect(CSVToArray(arrayToCSV(rows))).toEqual(rows);
  });
});

describe('downloadCSV', () => {
  test('creates a hidden link to the CSV blob and clicks it', () => {
    const link = { click: jest.fn(), setAttribute: jest.fn(), style: {} as CSSStyleDeclaration };
    const url = 'blob:csv';
    window.URL.createObjectURL = jest.fn(() => url);
    jest.spyOn(document, 'createElement').mockReturnValueOnce(link as unknown as HTMLAnchorElement);
    const appendChild = jest.spyOn(document.body, 'appendChild').mockImplementationOnce((n) => n);

    downloadCSV('"a"', 'out.csv');

    const blob = (window.URL.createObjectURL as jest.Mock).mock.calls[0][0] as Blob;
    expect(blob.type).toBe('text/plain');
    expect(link.style.display).toBe('none');
    expect(link.setAttribute).toHaveBeenCalledWith('href', url);
    expect(link.setAttribute).toHaveBeenCalledWith('download', 'out.csv');
    expect(appendChild).toHaveBeenCalledWith(link);
    expect(link.click).toHaveBeenCalledTimes(1);
  });
});
