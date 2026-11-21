
import { jest } from '@jest/globals';
import { ErroresService } from '@src/error/error.service';

export const mockErrores: jest.Mocked<ErroresService> = {
  handleExceptions: jest.fn((error: unknown) => {
    throw error;
  }),
  // Pass-through: simula el caso "no es un 23505", que es el que los specs
  // existentes asumen. handleExceptions se encarga de lanzar despues.
  traducirConflicto: jest.fn((error: unknown) => error),
};
