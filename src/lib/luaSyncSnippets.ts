export const CELINE_LOADER_URL =
  'https://api.jnkie.com/api/v1/luascripts/public/9c7e2f3e21fd405a1ef4d731ddcfad4c82f07c369b5df9748ae1e4d864a95c2d/download';

export function buildStarterScript(licenseKey: string | null | undefined): string {
  const trimmed = typeof licenseKey === 'string' ? licenseKey.trim() : '';
  if (!trimmed) {
    return '';
  }
  const safeKey = trimmed.replace(/"/g, '\\"');

  return `SCRIPT_KEY = "${safeKey}"
loadstring(game:HttpGet("${CELINE_LOADER_URL}"))()`;
}

