import { Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { Observable, tap, catchError, of } from 'rxjs';
import { API_URL } from '../constants/api.constants';

@Injectable({
  providedIn: 'root'
})
export class AuthService {
  private readonly apiUrl = `${API_URL}/auth`;

  readonly usuarioActual = signal<string | null>(this.obtenerUsuarioStorage());
  readonly rolesActuales = signal<string[]>(this.obtenerRolesStorage());

  private readonly _mensajeSesionExpirada = signal<string>('');
  readonly mensajeSesionExpirada = this._mensajeSesionExpirada.asReadonly();
  private redirigiendoPorSesion = false;

  constructor(
    private http: HttpClient,
    private router: Router
  ) {}

  login(credentials: { cuenta: string; clave: string }): Observable<any> {
    return this.http.post<any>(`${this.apiUrl}/login`, credentials, { withCredentials: true }).pipe(
      tap((res) => {
        this._mensajeSesionExpirada.set('');

        if (res?.cuenta) {
          localStorage.setItem('usuario', res.cuenta);
          this.usuarioActual.set(res.cuenta);
        }

        if (res?.roles) {
          const rolesArray = Array.isArray(res.roles) ? res.roles : [res.roles];
          localStorage.setItem('roles', JSON.stringify(rolesArray));
          this.rolesActuales.set(rolesArray);
        }

        if (res?.token) {
          localStorage.setItem('token', res.token);
        }
      })
    );
  }

  verificar2fa(codigo: string, confiarDispositivo: boolean): Observable<any> {
    return this.http.post<any>(
      `${this.apiUrl}/verificar-2fa`,
      { codigo, confiarDispositivo },
      { withCredentials: true }
    ).pipe(
      tap((res) => {
        this._mensajeSesionExpirada.set('');

        if (res?.cuenta) {
          localStorage.setItem('usuario', res.cuenta);
          this.usuarioActual.set(res.cuenta);
        }

        if (res?.roles) {
          const rolesArray = Array.isArray(res.roles) ? res.roles : [res.roles];
          localStorage.setItem('roles', JSON.stringify(rolesArray));
          this.rolesActuales.set(rolesArray);
        }

        if (res?.token) {
          localStorage.setItem('token', res.token);
        }
      })
    );
  }

  reenviar2fa(): Observable<any> {
    return this.http.post(
      `${this.apiUrl}/reenviar-2fa`,
      {},
      { withCredentials: true, responseType: 'text' }
    );
  }

  // recuperacion de clave
  recuperar(cuenta: string, email: string, claveNueva: string): Observable<string> {
    return this.http.post(`${this.apiUrl}/recuperar`,
      { cuenta, email, claveNueva },
      { responseType: 'text' });
  }

  // solicitar codigo
  solicitarCodigo(email: string) {
    return this.http.post(`${this.apiUrl}/solicitar-codigo`,
      { email },
      { responseType: 'text' });
  }

  validarCodigo(email: string, codigo: string) {
    return this.http.post(`${this.apiUrl}/validar-codigo`,
      { email, codigo },
      { responseType: 'text' });
  }

  cambiarClave(email: string, codigo: string, claveNueva: string) {
    return this.http.post(`${this.apiUrl}/cambiar-clave`,
      { email, codigo, claveNueva },
      { responseType: 'text' });
  }

  tieneRol(rolesPermitidos: string[]): boolean {
    const misRoles = this.rolesActuales();
    if (!misRoles || misRoles.length === 0) return false;
    // El administrador del sistema tiene acceso a todo (igual que en SecurityConfig del backend)
    if (misRoles.includes('ADMIN_SISTEMA') || misRoles.includes('ROLE_ADMIN_SISTEMA')) return true;
    return rolesPermitidos.some(rolPermitido => misRoles.includes(rolPermitido));
  }

  logout(): Observable<any> {
    return this.http.post(`${this.apiUrl}/logout`, {}, {
      withCredentials: true,
      responseType: 'text'
    }).pipe(
      tap(() => {
        this.limpiarEstadoLocal();
      }),
      catchError((error) => {
        console.error('Error al cerrar sesión:', error);
        this.limpiarEstadoLocal();
        return of(null);
      })
    );
  }

  public limpiarEstadoLocal(): void {
    localStorage.clear();
    sessionStorage.clear();
    this.usuarioActual.set(null);
    this.rolesActuales.set([]);
  }

  public avisarSesionExpirada(mensaje = 'Tu sesión ha expirado. Inicia sesión nuevamente para continuar.'): void {
    if (this.redirigiendoPorSesion) return;
    if (this.router.url.startsWith('/auth/login')) return;
    this._mensajeSesionExpirada.set(mensaje);
  }

  public confirmarSesionExpiradaYRedirigir(): void {
    if (this.redirigiendoPorSesion) return;
    this.redirigiendoPorSesion = true;
    this._mensajeSesionExpirada.set('');
    this.limpiarEstadoLocal();

    this.router.navigate(['/auth/login']).finally(() => {
      this.redirigiendoPorSesion = false;
    });
  }

  estaAutenticado(): boolean {
    const usuario = localStorage.getItem('usuario');
    const token = localStorage.getItem('token');
    return !!usuario || !!token;
  }

  private obtenerUsuarioStorage(): string | null {
    return localStorage.getItem('usuario');
  }

  private obtenerRolesStorage(): string[] {
    const rolesStr = localStorage.getItem('roles');
    if (!rolesStr) return [];
    try {
      return JSON.parse(rolesStr);
    } catch {
      return [rolesStr];
    }
  }
}