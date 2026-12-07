// 将 generate_file 的工具结果转为文件卡片数据；无效结果保留通用工具展示。
/** 解析 generate_file 工具返回的 JSON 文件信息。 */
export interface GeneratedFileResult {
  filename: string;
  mimeType: string;
  url: string;
}

export function projectGeneratedFileResult(result: unknown): GeneratedFileResult | null {
  if (typeof result !== 'object' || result === null || Array.isArray(result)) {
    return null;
  }
  const value = result as Record<string, unknown>;
  const { filename, mimeType, url } = value;
  if (
    typeof filename !== 'string' ||
    !filename.trim() ||
    typeof mimeType !== 'string' ||
    !mimeType.trim() ||
    typeof url !== 'string' ||
    !url.trim()
  ) {
    return null;
  }
  if (!/^https?:\/\//i.test(url)) {
    return null;
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
  } catch {
    return null;
  }
  return { filename, mimeType, url };
}
