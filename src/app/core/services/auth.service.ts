import { Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { Observable, tap, catchError, of } from 'rxjs';
import { API_URL } from '../constants/api.constants';

export interface RespuestaValidarCuenta {
  cuenta: string;
  correoEnmascarado: string;
}

export interface RespuestaRecordarCorreo {
  correoEnmascarado: string;
}

export interface RespuestaSolicitarCodigo {
  mensaje?: string;
  correoEnmascarado?: string;
}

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
        // El código de correo todavía no abre la sesión. Guardar aquí borraría
        // los roles del otro administrador que ya está en este navegador.
        if (res?.requiere2fa) {
          return;
        }
        this.guardarSesionLocal(res);
      })
    );
  }

  verificar2fa(codigo: string, confiarDispositivo: boolean): Observable<any> {
    return this.http.post<any>(
      `${this.apiUrl}/verificar-2fa`,
      { codigo, confiarDispositivo },
      { withCredentials: true }
    ).pipe(
      tap((res) => this.guardarSesionLocal(res))
    );
  }

  renovarPermisos(): Observable<any> {
    return this.http.get<any>(`${this.apiUrl}/renovar-permisos`, { withCredentials: true }).pipe(
      tap((res) => this.guardarSesionLocal(res))
    );
  }

  private guardarSesionLocal(res: any): void {
    this._mensajeSesionExpirada.set('');

    if (res?.cuenta) {
      localStorage.setItem('usuario', res.cuenta);
      this.usuarioActual.set(res.cuenta);
    }

    if (Array.isArray(res?.roles) && res.roles.length > 0) {
      localStorage.setItem('roles', JSON.stringify(res.roles));
      this.rolesActuales.set(res.roles);
    }

    if (res?.token) {
      localStorage.setItem('token', res.token);
    }
  }

  reenviar2fa(): Observable<any> {
    return this.http.post(
      `${this.apiUrl}/reenviar-2fa`,
      {},
      { withCredentials: true, responseType: 'text' }
    );
  }

  validarCuenta(cuenta: string): Observable<RespuestaValidarCuenta> {
    return this.http.get<RespuestaValidarCuenta>(`${this.apiUrl}/validar-cuenta`, {
      params: { cuenta: cuenta.trim() },
      withCredentials: true,
    });
  }

  recordarCorreo(identificador: string): Observable<RespuestaRecordarCorreo> {
    return this.http.get<RespuestaRecordarCorreo>(`${this.apiUrl}/recordar-correo`, {
      params: { identificador: identificador.trim() },
      withCredentials: true,
    });
  }

  recuperar(cuenta: string, email: string, claveNueva: string): Observable<string> {
    return this.http.post(`${this.apiUrl}/recuperar`,
      { cuenta, email, claveNueva },
      { withCredentials: true, responseType: 'text' });
  }

  solicitarCodigo(email: string): Observable<RespuestaSolicitarCodigo | string> {
    return this.http.post<RespuestaSolicitarCodigo | string>(
      `${this.apiUrl}/solicitar-codigo`,
      { email: email.trim() },
      { withCredentials: true }
    );
  }

  validarCodigo(email: string, codigo: string) {
    return this.http.post(`${this.apiUrl}/validar-codigo`,
      { email, codigo },
      { withCredentials: true, responseType: 'text' });
  }

  cambiarClave(email: string, codigo: string, claveNueva: string) {
    return this.http.post(`${this.apiUrl}/cambiar-clave`,
      { email, codigo, claveNueva },
      { withCredentials: true, responseType: 'text' });
  }

  tieneRol(rolesPermitidos: string[]): boolean {
    const misRoles = this.rolesActuales();
    if (!misRoles || misRoles.length === 0) return false;
    return rolesPermitidos.some(rolPermitido => misRoles.includes(rolPermitido));
  }

  /** El gerente y el administrador del sistema miran la tienda. No registran ni corrigen. */
  esSoloLecturaTienda(): boolean {
    const mira = this.tieneRol(['ADMIN_SISTEMA', 'ROLE_ADMIN_SISTEMA', 'GERENTE', 'ROLE_GERENTE']);
    const opera = this.tieneRol([
      'ADMIN_NEGOCIO', 'ROLE_ADMIN_NEGOCIO', 'ALMACENERO', 'ROLE_ALMACENERO', 'VENDEDOR', 'ROLE_VENDEDOR'
    ]);
    return mira && !opera;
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

  public limpiarMensajeSesionExpirada(): void {
    this._mensajeSesionExpirada.set('');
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