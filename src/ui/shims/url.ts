export function fileURLToPath(input: string | URL): string {
  return typeof input === 'string' ? input : input.href;
}
