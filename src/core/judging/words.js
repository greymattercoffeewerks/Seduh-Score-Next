const word = (labels, key) =>
  typeof key === 'string' && Object.hasOwn(labels, key) ? labels[key] : 'Unavailable';
export const passWord = (status) =>
  word({ issued: 'Issued', claimed: 'Claimed', revoked: 'Revoked', expired: 'Expired' }, status);
export const deviceWord = (status) =>
  word(
    {
      pending: 'Awaiting approval',
      approved: 'Approved',
      dropped: 'Disconnected',
      none: 'No device',
    },
    status ?? 'none',
  );
export const judgeWord = (status) =>
  word({ none: 'Not started', draft: 'Draft', submitted: 'Submitted' }, status);
