const candidate = require(process.argv[2]);
const member = process.argv[4];
const completion = (markDone) => ['pending', 'processing'].every(status => {
  const entry = { id: 'demo-entry', status };
  return markDone(entry) === entry && entry.status === 'done' && entry.id === 'demo-entry';
});
const total = (sum) => sum([{ amount: 7 }, { amount: -2 }, { amount: 0 }]) === 5 && sum([]) === 0;
const count = (countRows) => countRows([{}, null, {}, undefined, {}]) === 3 && countRows([]) === 0;
const contracts = {
  'completion': () => completion(candidate[member]),
  'total': () => total(candidate[member]),
  'count': () => count(candidate[member]),
  'payout-match': () => {
    const rows = [{ id: 'first' }, { id: 'wanted' }];
    return candidate.firstPayoutMatch(rows, 'wanted') === rows[1] && candidate.firstPayoutMatch(rows, 'missing') === null && candidate.firstPayoutMatch([], 'wanted') === null;
  },
};
console.log(contracts[process.argv[3]]() ? 'pass' : 'fail');
