export function githubStatusPayload(evidence, {context = 'nidarium-verify', targetUrl = null} = {}) {
  const passed = evidence.verification_status === 'passed' || evidence.verification_status === 'no-tests-required';
  const selection = evidence.selection ?? {};
  const execution = evidence.execution ?? {};
  const description = passed
    ? `${selection.selected_count ?? 0} of ${selection.total_count ?? 0} tests passed in ${execution.duration_ms ?? 0} ms`
    : evidence.verification_status === 'failed'
      ? 'Selected tests failed'
      : evidence.verification_status === 'incomplete'
        ? 'Verification was incomplete'
        : `Verification status: ${evidence.verification_status}`;
  const payload = {
    state: passed ? 'success' : 'failure',
    context,
    description: description.slice(0, 140)
  };
  if (targetUrl) payload.target_url = targetUrl;
  return payload;
}

export async function reportGithubStatus(payload, {repository, sha, token, apiUrl = 'https://api.github.com'}) {
  const response = await fetch(`${apiUrl}/repos/${repository}/statuses/${sha}`, {
    method: 'POST',
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      'user-agent': 'nidarium-verify'
    },
    body: JSON.stringify(payload)
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`GitHub status update failed (${response.status}): ${text.slice(0, 500)}`);
  }
  return response.json();
}
