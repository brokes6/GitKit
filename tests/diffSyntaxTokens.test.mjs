import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compactSyntaxTokens, fitsDiffSyntaxLimit } from '../src/diffSyntaxTokens.ts';

test('oversized text is rejected before scanning more rows or constructing a syntax cache key', () => {
  assert.equal(fitsDiffSyntaxLimit([{ text: 'a'.repeat(300_000) }]), true);
  assert.equal(fitsDiffSyntaxLimit([{ text: 'a'.repeat(300_000) }, { text: 'b' },
    { get text() { throw Error('read beyond the syntax limit'); } }]), false);
});

test('merges default-color tokens without dropping text', () => {
  const input = [
    { content: '  ', color: '#B4AEA3' },
    { content: 'override', color: '#B4AEA3' },
    { content: ' ', color: '#B4AEA3' },
    { content: 'fun', color: '#E9AB8D' },
    { content: ' ', color: '#B4AEA3' },
    { content: 'onCreate', color: '#E9AB8D' },
  ];
  const output = compactSyntaxTokens(input, '#b4aea3');
  assert.deepEqual(output, [
    { content: '  override ', color: undefined },
    { content: 'fun', color: '#E9AB8D' },
    { content: ' ', color: undefined },
    { content: 'onCreate', color: '#E9AB8D' },
  ]);
  assert.equal(output.map((token) => token.content).join(''), input.map((token) => token.content).join(''));
});
