/**
 * Every path an `apply_patch` call writes. A patch that cannot be read in full
 * throws, and the caller denies it (plan 03, D5).
 */

// Leading blanks are accepted on purpose: collecting a path too many is safe,
// missing one is not. An added line starts with `+` and never matches.
const HEADER = /^\s*\*\*\* (Add File|Update File|Delete File|Move to):(.*)$/;

export function patchTargets(text: string): string[] {
  const lines = text.split(/\r?\n/);
  const begin = lines.findIndex((l) => l.trim() === '*** Begin Patch');
  const end = lines.findLastIndex((l) => l.trim() === '*** End Patch');
  if (begin < 0 || end < begin) throw new Error('not an apply_patch body');

  const targets: string[] = [];
  let mode = '';
  for (const line of lines.slice(begin + 1, end)) {
    const header = HEADER.exec(line);
    if (header) {
      const file = header[2]!.trim();
      if (!file) throw new Error('patch header without a path');
      targets.push(file);
      if (header[1] !== 'Move to') mode = header[1]!;
    } else if (line.trim() === '*** End of File') {
      continue;
    } else if (mode === 'Add File' && line.startsWith('+')) {
      continue;
    } else if (mode === 'Update File' && (line === '' || /^[ +\-@]/.test(line))) {
      continue;
    } else {
      throw new Error(`unreadable patch line: ${line.slice(0, 60)}`);
    }
  }
  if (targets.length === 0) throw new Error('patch names no file');
  return targets;
}
