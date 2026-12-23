const path = {
  resolve(...parts: string[]): string {
    return parts.join('/');
  },
  dirname(input: string): string {
    const index = input.lastIndexOf('/');
    return index >= 0 ? input.slice(0, index) : '.';
  },
};

export default path;
