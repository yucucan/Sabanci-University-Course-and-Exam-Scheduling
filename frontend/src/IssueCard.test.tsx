// Findings keep their English description (the engines match on it) and are drawn in the current language.
import { afterEach, describe, expect, test } from 'vitest';
import { english, setLang } from './i18n.ts';
import { issueDescription, issueTitle, type Issue } from './IssueCard.tsx';

const params = { session: 'CS201-LEC-A', demand: 1200, capacity: 1100, room: 'FENS G077', over: 100 };
const overflow: Issue = {
  severity: 'error',
  title: 'Room capacity overflow',
  description: english('checks.descOverflow', params),
  text: { key: 'checks.descOverflow', params },
  courseIndex: 0,
};

afterEach(() => setLang('en'));

describe('finding descriptions', () => {
  test('the English is written from the key exactly as the checks always wrote it', () => {
    expect(overflow.description).toBe('CS201-LEC-A: 1200 students assigned to 1100 seats in FENS G077 (+100 overflow).');
    expect(issueDescription(overflow)).toBe(overflow.description);
  });

  test('Turkish uses the key, writes numbers the Turkish way and translates days and finding titles', () => {
    setLang('tr');
    expect(issueTitle(overflow.title)).toBe('Derslik kapasitesi aşımı');
    expect(issueDescription(overflow)).toBe('CS201-LEC-A: FENS G077 dersliğindeki 1.100 koltuğa 1.200 öğrenci atandı (100 kişi fazla).');
    const overlap = { description: '', text: { key: 'checks.descLinkedOverlap' as const, params: { a: 'A', b: 'B', day: 'MONDAY' } } };
    expect(issueDescription(overlap)).toBe('A ile B, PAZARTESİ günü çakışıyor.');
    const blocked = { description: '', text: { key: 'planning.wayBlockedRules' as const, params: { reasons: 'Instructor unavailable, Rule violation: R1' } } };
    expect(issueDescription(blocked)).toMatch(/^Engelleyen: Öğretim üyesi uygun değil, .*R1\./);
  });

  test('a finding saved before descriptions had keys shows its English', () => {
    setLang('tr');
    expect(issueDescription({ description: 'Older text.' })).toBe('Older text.');
  });
});
