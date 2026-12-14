import { jest } from '@jest/globals';

/**
 * Mock del embudo de errores: relanza tal cual, que es el comportamiento que
 * los specs de servicio asumen cuando verifican que el error sube.
 *
 * No se tipa como `jest.Mocked<ErroresService>` porque el embudo tiene metodos
 * privados y ese tipo exige implementarlos todos.
 */
export const mockErrores = {
  handleExceptions: jest.fn((error: unknown): never => {
    throw error;
  }),
};
