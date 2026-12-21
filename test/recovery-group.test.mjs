import test from 'node:test';
import assert from 'node:assert/strict';
import { recoveryGroups } from '../src/platform/recovery.mjs';

test('按项目标识归组，保留最近一次，重名和无标识备份隔离', () => {
  const rows = [['first','one',4], ['other','two',6], ['old','one',1], ['legacy',null,3], ['older',null,2]];
  const drafts = rows.map(([id,projectId,updated]) => ({ id, projectId, updated, title: '同名' }));
  assert.deepEqual(recoveryGroups(drafts).map(group => group.map(draft => draft.id)),
    [['other'], ['first','old'], ['legacy'], ['older']]);
  assert.equal(drafts[0].id, 'first');
});
