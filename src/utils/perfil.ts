export interface DatosPerfil {
  nombre: string;
  celular: string;
}

export interface ErroresPerfil {
  nombre?: string;
  celular?: string;
}

export function validarNombreCompleto(valor: string): string | null {
  const nombre = valor.trim().replace(/\s+/g, ' ');
  if (nombre.length < 2) return 'Escribe tu nombre y al menos un apellido.';
  if (nombre.length > 80) return 'El nombre es demasiado largo (máximo 80 caracteres).';

  const partes = nombre.split(' ');
  if (partes.length < 2) return 'Escribe tu nombre y al menos un apellido.';
  if (partes.some((parte) => !/^[\p{L}\p{M}]+(?:['’-][\p{L}\p{M}]+)*$/u.test(parte))) {
    return 'Usa letras en tu nombre; se permiten espacios, guiones y apóstrofes.';
  }
  return null;
}

// Mismas reglas que el registro (app/(auth)/registro.tsx): nombre de al menos
// nombre y apellido, y celular de 7 a 15 dígitos. El celular se guarda solo con dígitos.
export function validarDatosPerfil(
  entrada: DatosPerfil,
): { datos: DatosPerfil } | { errores: ErroresPerfil } {
  const nombre = entrada.nombre.trim().replace(/\s+/g, ' ');
  const celular = entrada.celular.replace(/\D/g, '');
  const errores: ErroresPerfil = {};

  const errorNombre = validarNombreCompleto(nombre);
  if (errorNombre) errores.nombre = errorNombre;

  if (celular.length < 7 || celular.length > 15) errores.celular = 'Ingresa un número de celular válido.';

  if (errores.nombre || errores.celular) return { errores };
  return { datos: { nombre, celular } };
}
