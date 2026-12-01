import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { NotificationService } from '../services/notification.service';

export const errorInterceptor: HttpInterceptorFn = (req, next) => {
  const notificationService = inject(NotificationService);
  const router = inject(Router);

  return next(req).pipe(
    catchError((error: HttpErrorResponse) => {
      const esRutaAuth = req.url.includes('/api/auth/');

      if (esRutaAuth) {
        if (error.status === 0) {
          notificationService.mostrar('El servidor no responde.', 'error');
        }
        return throwError(() => error);
      }

      if (error.status === 401) {
        notificationService.mostrar('Sesión expirada. Redirigiendo al login...', 'error');
        router.navigate(['/login']);
      } else if (error.status === 403) {
        notificationService.mostrar('No tienes permisos.', 'error');
      } else if (error.status === 0) {
        notificationService.mostrar('El servidor no responde.', 'error');
      }

      return throwError(() => error);
    })
  );
};