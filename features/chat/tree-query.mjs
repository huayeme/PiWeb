import {treeView} from './tree-view.mjs';

export function createTreeQuery({home = ''} = {}) {
  const fixedHome = String(home || '');

  return function read(record) {
    const agent = record.session;
    const manager = agent.sessionManager;
    const nodes = treeView(manager, fixedHome);
    return {sessionId:agent.sessionId, leafId:manager.getLeafId(), streaming:record.streaming, nodes};
  };
}
