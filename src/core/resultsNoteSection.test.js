// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({ setNote: vi.fn() }));
vi.mock('./publicResults.js', () => ({ setResultsNote: mocks.setNote }));

const { createResultsNoteSection, describeNoteError, buildUnpublishNoteConfirm } =
  await import('./resultsNoteSection.js');

const settle = () => new Promise((r) => setTimeout(r, 0));
const click = (root, text) =>
  [...root.querySelectorAll('button')].find((b) => b.textContent === text).click();
const make = () => {
  const section = createResultsNoteSection({ orgId: 'o', eventId: 'e', client: {} });
  document.body.replaceChildren(section.element);
  return section;
};

beforeEach(() => {
  mocks.setNote.mockReset();
  mocks.setNote.mockResolvedValue({ note: 'Hello', noteAt: '2026-12-04T01:00:00Z' });
});

describe('describeNoteError', () => {
  it.each([
    [{ hint: 'results_not_published' }, 'Publish the results first.'],
    [{ hint: 'note_too_long' }, 'Keep it to 300 characters.'],
    [{ hint: 'note_bad_character' }, /character that cannot be shown/],
    [{ message: 'event x not found' }, 'That event could not be found.'],
    [{ message: 'boom' }, /Something went wrong saving that note/],
  ])('words %j plainly', (err, expected) => {
    const words = describeNoteError(err);
    if (expected instanceof RegExp) expect(words).toMatch(expected);
    else expect(words).toBe(expected);
    expect(words).not.toContain('boom');
  });
});

describe('the results note section', () => {
  it('shows only the "publish first" line while unpublished', () => {
    const s = make();
    expect(s.element.textContent).toContain('once the results are published');
    expect(s.element.querySelector('button')).toBeNull();
  });

  it('Save is off until there is new text, the counter follows typing, Save sends the trimmed text', async () => {
    const s = make();
    s.update({ published: true });
    click(s.element, 'Add a note');
    const field = s.element.querySelector('textarea');
    expect(document.activeElement).toBe(field);
    expect(field.getAttribute('maxlength')).toBe('300');
    expect(field.getAttribute('aria-describedby')).toContain('results-note-counter');
    const save = [...s.element.querySelectorAll('button')].find(
      (b) => b.textContent === 'Save note',
    );
    expect(save.disabled).toBe(true);
    field.value = '  Hello ';
    field.dispatchEvent(new Event('input'));
    expect(s.element.querySelector('.results-note-counter').textContent).toBe('8 / 300');
    expect(save.disabled).toBe(false);
    save.click();
    await settle();
    expect(mocks.setNote).toHaveBeenCalledWith('o', 'e', 'Hello', {});
    expect(s.hasNote()).toBe(true);
    expect(s.element.querySelector('.results-note-caption').textContent).toBe('Updated 4 Dec 2026');
    expect(document.activeElement.textContent).toBe('Edit note');
  });

  it('Cancel returns to the Add button and sends nothing', () => {
    const s = make();
    s.update({ published: true });
    click(s.element, 'Add a note');
    click(s.element, 'Cancel');
    expect(mocks.setNote).not.toHaveBeenCalled();
    expect(document.activeElement.textContent).toBe('Add a note');
  });

  it('forgets the note, the draft and the old status when the result is unpublished', async () => {
    const s = make();
    s.update({ published: true, note: 'Old' });
    click(s.element, 'Edit note');
    s.element.querySelector('textarea').value = 'x';
    s.element.querySelector('textarea').dispatchEvent(new Event('input'));
    click(s.element, 'Save note');
    await settle();
    expect(s.element.querySelector('.results-note-live').textContent).toContain('Note saved');
    s.update({ published: false });
    expect(s.hasNote()).toBe(false);
    expect(s.element.querySelector('.results-note-live').textContent).toBe('');
    s.update({ published: true });
    click(s.element, 'Add a note');
    expect(s.element.querySelector('textarea').value).toBe('');
  });

  it('an error keeps the draft and the editor open', async () => {
    mocks.setNote.mockRejectedValue({ hint: 'note_too_long' });
    const s = make();
    s.update({ published: true });
    click(s.element, 'Add a note');
    const field = s.element.querySelector('textarea');
    field.value = 'abc';
    field.dispatchEvent(new Event('input'));
    click(s.element, 'Save note');
    await settle();
    expect(s.element.querySelector('.results-note-live').dataset.tone).toBe('error');
    expect(s.element.querySelector('textarea').value).toBe('abc');
  });
});

describe('buildUnpublishNoteConfirm', () => {
  it('names the consequence and wires both buttons', () => {
    const onKeep = vi.fn();
    const onConfirm = vi.fn();
    const node = buildUnpublishNoteConfirm({ onKeep, onConfirm });
    expect(node.textContent).toContain('deletes the note from the organisers');
    click(node, 'Keep published');
    click(node, 'Unpublish and delete note');
    expect(onKeep).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
