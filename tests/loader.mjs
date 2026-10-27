// Membuat impor "npm:postgres@..." (gaya Deno) bisa jalan di Node saat pengujian.
export async function resolve(specifier, context, next) {
  if (specifier.startsWith('npm:postgres')) {
    return next('postgres', { ...context, parentURL: import.meta.url });
  }
  return next(specifier, context);
}
