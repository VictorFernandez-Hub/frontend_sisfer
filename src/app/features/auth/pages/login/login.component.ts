import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import {
  Observable,
  Subject,
  catchError,
  debounceTime,
  distinctUntilChanged,
  finalize,
  of,
  switchMap,
  tap,
} from 'rxjs';
import { AuthService } from '@core/services/auth.service';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, FormsModule],
  templateUrl: './login.component.html',
  styleUrl: './login.component.css',
})
export class LoginComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  loginForm: FormGroup;

  cuentaActivada = false;
  cargandoLogin = signal(false);
  verificandoCuenta = signal(false);

  errorLoginGeneral = signal('');
  errorCuenta = signal('');
  errorClave = signal('');
  cuentaValida = signal<boolean | null>(null);

  hideLoginPassword = signal(true);
  hideRecoveryPassword = signal(true);
  mostrarReglasRecuperar = signal(false);

  // Flujo 2FA
  pendiente2fa = signal(false);
  correo2fa = signal('');
  codigo2fa = '';
  confiarDispositivo = true;
  verificando2fa = signal(false);
  error2fa = signal('');
  segundos2fa = signal(0);
  private timer2fa: ReturnType<typeof setInterval> | null = null;

  // Flujo Recuperar contraseña
  mostrarRecuperar = signal(false);
  identificadorRecuperar = '';
  errorRecuperarIdentificador = signal('');
  correoRecordado = signal('');
  consultandoCorreo = signal(false);
  cuentaBloqueadaRecuperar = signal(false);
  mensajeBloqueoRecuperar = signal(
    'Tu cuenta está bloqueada o inactiva. Debe ser activada antes de solicitar un código de recuperación.'
  );

  correoEnviado = signal(false);
  enviandoCodigo = signal(false);
  destinoCodigo = signal('');
  codigoIngresado = '';
  errorRecuperarCodigo = signal('');
  codigoValido = signal(false);
  segundosRestantes = signal(0);
  private timerRecuperar: ReturnType<typeof setInterval> | null = null;

  claveNueva = '';
  confirmarClaveNueva = '';
  errorRecuperarClave = signal('');
  exitoRecuperar = signal('');

  private readonly cuentaInput$ = new Subject<string>();
  private ultimaCuentaConsultada = '';
  private blurReglasTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.loginForm = this.fb.group({
      cuenta: ['', [Validators.required]],
      clave: ['', [Validators.required]],
      rememberMe: [true],
    });
  }

  ngOnInit(): void {
    this.cuentaActivada = this.route.snapshot.queryParamMap.get('activada') === '1';

    this.loginForm.get('cuenta')?.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((valor: string) => {
        const limpia = (valor ?? '').trim();
        this.errorLoginGeneral.set('');
        this.errorCuenta.set('');

        if (!limpia) {
          this.verificandoCuenta.set(false);
          this.cuentaValida.set(null);
          this.ultimaCuentaConsultada = '';
          this.cuentaInput$.next('');
          return;
        }

        if (limpia.includes('@')) {
          this.verificandoCuenta.set(false);
          this.cuentaValida.set(false);
          this.ultimaCuentaConsultada = '';
          this.errorCuenta.set('Solo se permite nombre de usuario, no correo electrónico.');
          this.cuentaInput$.next('');
          return;
        }

        this.verificandoCuenta.set(true);
        this.cuentaValida.set(null);
        this.cuentaInput$.next(limpia);
      });

    this.cuentaInput$
      .pipe(
        debounceTime(350),
        distinctUntilChanged(),
        switchMap((cuenta) => {
          if (!cuenta || cuenta.includes('@')) {
            return of(null);
          }
          this.ultimaCuentaConsultada = cuenta;
          return this.authService.validarCuenta(cuenta).pipe(
            catchError((err: HttpErrorResponse) => of({ __error: err }))
          );
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe((resultado) => {
        const actual = (this.loginForm.get('cuenta')?.value ?? '').trim();
        if (!actual || actual.includes('@')) {
          this.verificandoCuenta.set(false);
          return;
        }

        if (actual !== this.ultimaCuentaConsultada) {
          return;
        }

        this.verificandoCuenta.set(false);

        if (!resultado) {
          this.cuentaValida.set(null);
          return;
        }

        if ('__error' in resultado) {
          this.cuentaValida.set(false);
          this.errorCuenta.set(
            this.extraerMensajeError(resultado.__error, 'El usuario ingresado no existe.')
          );
          return;
        }

        this.errorCuenta.set('');
        this.cuentaValida.set(true);
      });

    this.loginForm.get('clave')?.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.errorLoginGeneral.set('');
        this.errorClave.set('');
      });

    this.destroyRef.onDestroy(() => {
      this.limpiarTimers();
    });
  }

  toggleLoginPasswordVisibility(): void {
    this.hideLoginPassword.update((v) => !v);
  }

  toggleRecoveryPasswordVisibility(): void {
    this.hideRecoveryPassword.update((v) => !v);
  }

  activarReglasRecuperar(): void {
    if (this.blurReglasTimer) {
      clearTimeout(this.blurReglasTimer);
      this.blurReglasTimer = null;
    }
    this.mostrarReglasRecuperar.set(true);
  }

  ocultarReglasRecuperar(): void {
    this.blurReglasTimer = setTimeout(() => {
      this.mostrarReglasRecuperar.set(false);
    }, 120);
  }

  onSubmit(): void {
    this.errorLoginGeneral.set('');
    this.errorCuenta.set('');
    this.errorClave.set('');

    const cuenta = (this.loginForm.get('cuenta')?.value ?? '').trim();
    const clave = this.loginForm.get('clave')?.value ?? '';
    const confiar = Boolean(this.loginForm.get('rememberMe')?.value);

    let valido = true;
    if (!cuenta) {
      this.errorCuenta.set('Ingresa tu nombre de usuario.');
      valido = false;
    } else if (cuenta.includes('@')) {
      this.errorCuenta.set('Solo se permite nombre de usuario, no correo electrónico.');
      this.cuentaValida.set(false);
      valido = false;
    }

    if (!clave) {
      this.errorClave.set('Ingresa tu contraseña.');
      valido = false;
    }

    if (!valido) {
      return;
    }

    this.cargandoLogin.set(true);

    const ejecutarLogin$: Observable<any> =
      this.cuentaValida() === true && this.ultimaCuentaConsultada === cuenta
        ? of(null)
        : this.authService.validarCuenta(cuenta).pipe(
            tap(() => {
              this.ultimaCuentaConsultada = cuenta;
              this.cuentaValida.set(true);
              this.errorCuenta.set('');
            }),
            catchError((err: HttpErrorResponse): Observable<never> => {
              this.cuentaValida.set(false);
              this.errorCuenta.set(
                this.extraerMensajeError(err, 'El usuario ingresado no existe.')
              );
              throw err;
            })
          );

    ejecutarLogin$
      .pipe(
        switchMap((): Observable<any> =>
          this.authService.login({ cuenta, clave }).pipe(
            switchMap((res: any): Observable<any> => {
              if (res?.requiere2fa) {
                this.pendiente2fa.set(true);
                this.correo2fa.set(res?.correoEnmascarado || 'tu correo registrado');
                this.codigo2fa = '';
                this.confiarDispositivo = confiar;
                this.error2fa.set('');
                this.iniciarContador2fa(60);
                return of(null);
              }
              return of(res);
            })
          )
        ),
        finalize(() => this.cargandoLogin.set(false)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: (res) => {
          if (res) {
            this.router.navigate(['/usuarios']);
          }
        },
        error: (err: HttpErrorResponse) => {
          const msg = this.extraerMensajeError(
            err,
            'No se pudo iniciar sesión. Verifica tus credenciales.'
          );
          const msgLower = msg.toLowerCase();

          if (err.status === 404 && !this.errorCuenta()) {
            this.cuentaValida.set(false);
            this.errorCuenta.set(this.extraerMensajeError(err, 'El usuario ingresado no existe.'));
            return;
          }

          if (
            msgLower.includes('contrato') ||
            msgLower.includes('expir') ||
            msgLower.includes('vencid')
          ) {
            this.errorLoginGeneral.set(msg);
            return;
          }

          if (err.status === 403) {
            this.errorLoginGeneral.set(
              msg || 'Cuenta bloqueada o inactiva. Comuníquese con el administrador.'
            );
            return;
          }

          if (err.status === 401 || msgLower.includes('contraseña')) {
            this.errorClave.set(msg);
            return;
          }

          if (!this.errorCuenta()) {
            this.errorLoginGeneral.set(msg);
          }
        },
      });
  }

  confirmar2fa(): void {
    const codigo = this.codigo2fa.trim();
    this.error2fa.set('');

    if (!/^\d{6}$/.test(codigo)) {
      this.error2fa.set('Ingresa el código numérico de 6 dígitos.');
      return;
    }

    this.verificando2fa.set(true);

    this.authService
      .verificar2fa(codigo, this.confiarDispositivo)
      .pipe(
        finalize(() => this.verificando2fa.set(false)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: () => {
          this.limpiarTimer2fa();
          this.pendiente2fa.set(false);
          this.codigo2fa = '';
          this.router.navigate(['/usuarios']);
        },
        error: (err: HttpErrorResponse) => {
          this.error2fa.set(
            this.extraerMensajeError(err, 'Código de verificación inválido o vencido.')
          );
        },
      });
  }

  reenviarCodigo2fa(): void {
    if (this.segundos2fa() > 0) return;
    this.error2fa.set('');

    this.authService
      .reenviar2fa()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.iniciarContador2fa(60);
        },
        error: (err: HttpErrorResponse) => {
          this.error2fa.set(
            this.extraerMensajeError(err, 'No se pudo reenviar el código en este momento.')
          );
        },
      });
  }

  cancelar2fa(): void {
    this.limpiarTimer2fa();
    this.pendiente2fa.set(false);
    this.codigo2fa = '';
    this.error2fa.set('');
    this.correo2fa.set('');
  }

  abrirRecuperarConCuenta(): void {
    this.errorLoginGeneral.set('');
    this.errorCuenta.set('');
    this.errorClave.set('');

    const cuentaActual = (this.loginForm.get('cuenta')?.value ?? '').trim();
    const esUsuarioValidado =
      this.cuentaValida() === true && !!cuentaActual && !cuentaActual.includes('@');

    this.identificadorRecuperar = cuentaActual && !cuentaActual.includes('@') ? cuentaActual : '';
    this.errorRecuperarIdentificador.set('');
    this.correoRecordado.set('');
    this.cuentaBloqueadaRecuperar.set(false);
    this.correoEnviado.set(false);
    this.codigoValido.set(false);
    this.exitoRecuperar.set('');
    this.mostrarRecuperar.set(true);

    if (esUsuarioValidado) {
      this.consultandoCorreo.set(true);
      this.authService
        .recordarCorreo(cuentaActual)
        .pipe(
          finalize(() => this.consultandoCorreo.set(false)),
          takeUntilDestroyed(this.destroyRef)
        )
        .subscribe({
          next: (res) => {
            this.procesarRespuestaCorreoRecordado(res);
          },
          error: (err: HttpErrorResponse) => {
            this.manejarErrorBloqueoORecuperacion(err, 'No se encontró un correo asociado.');
          },
        });
    }
  }

  volverAlLogin(): void {
    this.limpiarTimers();
    this.mostrarRecuperar.set(false);
    this.pendiente2fa.set(false);
    this.errorRecuperarIdentificador.set('');
    this.errorRecuperarCodigo.set('');
    this.errorRecuperarClave.set('');
    this.exitoRecuperar.set('');
    this.correoRecordado.set('');
    this.cuentaBloqueadaRecuperar.set(false);
    this.correoEnviado.set(false);
    this.codigoValido.set(false);
    this.codigoIngresado = '';
    this.claveNueva = '';
    this.confirmarClaveNueva = '';
  }

  onCambioIdentificadorRecuperar(): void {
    this.errorRecuperarIdentificador.set('');
    this.correoRecordado.set('');
    this.cuentaBloqueadaRecuperar.set(false);
  }

  recordarCorreoPorUsuario(): void {
    const id = this.identificadorRecuperar.trim();
    this.errorRecuperarIdentificador.set('');
    this.correoRecordado.set('');
    this.cuentaBloqueadaRecuperar.set(false);

    if (!id) {
      this.errorRecuperarIdentificador.set('Ingresa tu usuario o correo registrado.');
      return;
    }

    this.consultandoCorreo.set(true);
    this.authService
      .recordarCorreo(id)
      .pipe(
        finalize(() => this.consultandoCorreo.set(false)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: (res) => {
          this.procesarRespuestaCorreoRecordado(res);
        },
        error: (err: HttpErrorResponse) => {
          this.manejarErrorBloqueoORecuperacion(err, 'No se encontró un correo asociado.');
        },
      });
  }

  enviarCodigo(): void {
    if (this.cuentaBloqueadaRecuperar()) {
      return;
    }

    const id = this.identificadorRecuperar.trim();
    this.errorRecuperarIdentificador.set('');

    if (!id) {
      this.errorRecuperarIdentificador.set('Ingresa tu usuario o correo registrado.');
      return;
    }

    this.enviandoCodigo.set(true);
    this.authService
      .solicitarCodigo(id)
      .pipe(
        finalize(() => this.enviandoCodigo.set(false)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: (res) => {
          const payload =
            typeof res === 'object' && res !== null
              ? (res as Record<string, any>)
              : null;
          const textoRespuesta =
            typeof res === 'string'
              ? res
              : typeof payload?.['mensaje'] === 'string'
                ? payload['mensaje']
                : '';

          if (this.esRespuestaBloqueada(payload) || this.esTextoBloqueado(textoRespuesta)) {
            this.activarEstadoBloqueo(textoRespuesta || undefined);
            return;
          }

          const destino =
            payload && payload['correoEnmascarado']
              ? String(payload['correoEnmascarado'])
              : this.correoRecordado() || id;
          this.destinoCodigo.set(destino);
          this.correoEnviado.set(true);
          this.codigoValido.set(false);
          this.codigoIngresado = '';
          this.errorRecuperarCodigo.set('');
          this.iniciarContadorRecuperar(60);
        },
        error: (err: HttpErrorResponse) => {
          this.manejarErrorBloqueoORecuperacion(
            err,
            'No se pudo enviar el código de recuperación.'
          );
        },
      });
  }

  validarCodigo(): void {
    const codigo = this.codigoIngresado.trim();
    this.errorRecuperarCodigo.set('');

    if (!/^\d{6}$/.test(codigo)) {
      this.errorRecuperarCodigo.set('Ingresa el código de 6 dígitos.');
      return;
    }

    this.authService
      .validarCodigo(this.identificadorRecuperar.trim(), codigo)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.codigoValido.set(true);
          this.errorRecuperarCodigo.set('');
        },
        error: (err: HttpErrorResponse) => {
          this.errorRecuperarCodigo.set(
            this.extraerMensajeError(err, 'El código ingresado no es válido.')
          );
        },
      });
  }

  recuperarClave(): void {
    this.errorRecuperarClave.set('');

    if (
      !this.tieneMinimo(this.claveNueva) ||
      !this.tieneMayuscula(this.claveNueva) ||
      !this.tieneNumero(this.claveNueva) ||
      !this.tieneSimbolo(this.claveNueva)
    ) {
      this.errorRecuperarClave.set(
        'La clave debe tener mínimo 8 caracteres, una mayúscula, un número y un símbolo.'
      );
      return;
    }

    if (this.claveNueva !== this.confirmarClaveNueva) {
      this.errorRecuperarClave.set('Las contraseñas no coinciden.');
      return;
    }

    this.authService
      .cambiarClave(this.identificadorRecuperar.trim(), this.codigoIngresado.trim(), this.claveNueva)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (msg) => {
          this.exitoRecuperar.set(
            typeof msg === 'string' && msg.trim()
              ? msg.trim()
              : 'Clave actualizada. Ya puede iniciar sesión.'
          );
        },
        error: (err: HttpErrorResponse) => {
          this.errorRecuperarClave.set(
            this.extraerMensajeError(err, 'No se pudo actualizar la contraseña.')
          );
        },
      });
  }

  tieneMinimo(valor: string): boolean {
    return (valor ?? '').length >= 8;
  }

  tieneMayuscula(valor: string): boolean {
    return /[A-Z]/.test(valor ?? '');
  }

  tieneNumero(valor: string): boolean {
    return /[0-9]/.test(valor ?? '');
  }

  tieneSimbolo(valor: string): boolean {
    return /[^A-Za-z0-9]/.test(valor ?? '');
  }

  private procesarRespuestaCorreoRecordado(res: any): void {
    if (this.esRespuestaBloqueada(res)) {
      this.activarEstadoBloqueo(res?.mensaje);
      return;
    }
    this.correoRecordado.set(res?.correoEnmascarado || '');
  }

  private manejarErrorBloqueoORecuperacion(err: HttpErrorResponse, fallback: string): void {
    if (this.esErrorCuentaBloqueada(err)) {
      this.activarEstadoBloqueo(this.extraerMensajeError(err, ''));
      return;
    }
    this.errorRecuperarIdentificador.set(this.extraerMensajeError(err, fallback));
  }

  private activarEstadoBloqueo(mensajePersonalizado?: string): void {
    this.cuentaBloqueadaRecuperar.set(true);
    this.correoEnviado.set(false);
    this.errorRecuperarIdentificador.set('');
    if (mensajePersonalizado && mensajePersonalizado.trim()) {
      this.mensajeBloqueoRecuperar.set(mensajePersonalizado.trim());
    } else {
      this.mensajeBloqueoRecuperar.set(
        'Tu cuenta está bloqueada o inactiva. Debe ser activada antes de solicitar un código de recuperación.'
      );
    }
  }

  private esRespuestaBloqueada(res: any): boolean {
    if (!res || typeof res !== 'object') return false;
    const estado = String(res.estado ?? res.status ?? res.codigo ?? res.code ?? '').toLowerCase();
    return (
      res.bloqueado === true ||
      res.cuentaBloqueada === true ||
      res.activo === false ||
      res.activa === false ||
      ['bloqueado', 'bloqueada', 'locked', 'inactivo', 'inactiva', 'inactive', 'suspended', 'no_activado'].includes(
        estado
      )
    );
  }

  private esTextoBloqueado(texto: string): boolean {
    const limpio = (texto ?? '').toLowerCase();
    return (
      limpio.includes('bloquead') ||
      limpio.includes('inactiv') ||
      limpio.includes('no activad') ||
      limpio.includes('debe activar') ||
      limpio.includes('debe ser activad') ||
      limpio.includes('contrato')
    );
  }

  private esErrorCuentaBloqueada(err: HttpErrorResponse): boolean {
    if (!err) return false;
    if (err.status === 423) return true;

    const payload = typeof err.error === 'object' && err.error !== null ? err.error : null;
    if (payload && this.esRespuestaBloqueada(payload)) {
      return true;
    }

    const texto = this.extraerMensajeError(err, '').toLowerCase();
    return (
      this.esTextoBloqueado(texto) ||
      texto.includes('locked') ||
      texto.includes('suspended')
    );
  }

  private iniciarContador2fa(segundos: number): void {
    this.limpiarTimer2fa();
    this.segundos2fa.set(segundos);
    this.timer2fa = setInterval(() => {
      const actual = this.segundos2fa();
      if (actual <= 1) {
        this.limpiarTimer2fa();
        this.segundos2fa.set(0);
      } else {
        this.segundos2fa.set(actual - 1);
      }
    }, 1000);
  }

  private iniciarContadorRecuperar(segundos: number): void {
    this.limpiarTimerRecuperar();
    this.segundosRestantes.set(segundos);
    this.timerRecuperar = setInterval(() => {
      const actual = this.segundosRestantes();
      if (actual <= 1) {
        this.limpiarTimerRecuperar();
        this.segundosRestantes.set(0);
      } else {
        this.segundosRestantes.set(actual - 1);
      }
    }, 1000);
  }

  private limpiarTimer2fa(): void {
    if (this.timer2fa) {
      clearInterval(this.timer2fa);
      this.timer2fa = null;
    }
  }

  private limpiarTimerRecuperar(): void {
    if (this.timerRecuperar) {
      clearInterval(this.timerRecuperar);
      this.timerRecuperar = null;
    }
  }

  private limpiarTimers(): void {
    this.limpiarTimer2fa();
    this.limpiarTimerRecuperar();
    if (this.blurReglasTimer) {
      clearTimeout(this.blurReglasTimer);
      this.blurReglasTimer = null;
    }
  }

  private extraerMensajeError(err: HttpErrorResponse, fallback: string): string {
    if (!err) return fallback;
    if (typeof err.error === 'string' && err.error.trim()) {
      return err.error.trim();
    }
    if (err.error && typeof err.error === 'object') {
      if (typeof err.error.mensaje === 'string' && err.error.mensaje.trim()) {
        return err.error.mensaje.trim();
      }
      if (typeof err.error.message === 'string' && err.error.message.trim()) {
        return err.error.message.trim();
      }
    }
    if (err.status === 401) {
      return 'Usuario o contraseña incorrectos.';
    }
    return fallback;
  }
}