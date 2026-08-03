export const createAsyncStateGuard = () => {
  let latestRequestId = 0;
  let mutationVersion = 0;

  return {
    beginRequest() {
      latestRequestId += 1;
      return { requestId: latestRequestId, mutationVersion };
    },
    markMutation() {
      mutationVersion += 1;
      return mutationVersion;
    },
    canApply(token) {
      return Boolean(
        token
        && token.requestId === latestRequestId
        && token.mutationVersion === mutationVersion
      );
    },
    snapshot() {
      return { latestRequestId, mutationVersion };
    },
  };
};
