import { HttpInterceptorFn, HttpErrorResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { AuthService } from '../services/auth.service';

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const authService = inject(AuthService);

  // Adjuntamos cookies de sesión
  const authReq = req.clone({
    withCredentials: true
  });

  return next(authReq).pipe(
    catchError((error: HttpErrorResponse) => {
      const esRutaAuth = req.url.includes('/api/auth/');

      // Si la sesión expiró o no existe (401) fuera de /api/auth/, mostramos el aviso y esperamos "Aceptar"
      if (error.status === 401 && !esRutaAuth) {
        authService.avisarSesionExpirada();
      }

      // Si es 403 (Permisos insuficientes), simplemente mostramos el error sin destruir la sesión
      if (error.status === 403) {
        console.warn('No tienes permisos suficientes para acceder a este recurso.');
      }

      return throwError(() => error);
    })
  );
};