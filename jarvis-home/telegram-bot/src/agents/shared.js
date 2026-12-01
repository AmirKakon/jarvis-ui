const TOOL_RESULT_TYPES = ['web_search_tool_result', 'web_fetch_tool_result', 'code_execution_result'];

// Match known result-block types plus any future *_tool_result variants (e.g.
// the newer code_execution / dynamic-filtering block names), so the "text after
// the last tool result" logic keeps working as tool versions evolve.
function isToolResult(type) {
  return TOOL_RESULT_TYPES.includes(type) || /_tool_result$/.test(type || '');
}

function extractResponseContent(data) {
  const blocks = Array.isArray(data?.content) ? data.content : [];
  const lastToolIdx = blocks.findLastIndex((b) => isToolResult(b?.type));
  const hasToolResults = lastToolIdx >= 0;

  const textParts = [];
  const sources = new Map();

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (block?.type !== 'text') continue;
    if (hasToolResults && i <= lastToolIdx) continue;

    textParts.push(block.text || '');
    for (const cite of (Array.isArray(block.citations) ? block.citations : [])) {
      if (cite?.url && !sources.has(cite.url)) {
        sources.set(cite.url, cite.title || cite.url);
      }
    }
  }

  return {
    text: textParts.join('').trim(),
    sources: [...sources.entries()].map(([url, title]) => ({ url, title })),
    searched: hasToolResults,
  };
}

/** Joined text blocks of a Messages API response; skips thinking and tool blocks. */
function responseText(data) {
  return (data?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
}

export { TOOL_RESULT_TYPES, isToolResult, extractResponseContent, responseText };
