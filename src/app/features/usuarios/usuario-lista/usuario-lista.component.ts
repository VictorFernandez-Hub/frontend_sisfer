import { Component, OnInit, OnDestroy, DestroyRef, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { fromEvent, merge, of } from 'rxjs';
import { UsuarioService } from '../servicios/usuario.service';
import { RolService } from '../servicios/rol.service';
import { BuscadorComponent } from '../../../shared/components/buscador/buscador.component';
import { VentanaErrorComponent } from '../../../shared/components/ventana-error/ventana-error.component';
import { UsuarioResponseDTO } from '../modelos/usuario.model';
import { NotificationService, TipoNotificacion } from '../../../core/services/notification.service';
import { ConsultaIdentidadService } from '../../../core/services/consulta-identidad.service';
import { extraerMensajeError } from '../../../shared/utils/http-error.util';
import { enmascararNombre } from '../../../shared/utils/privacidad.util';

declare var bootstrap: any;

@Component({
  selector: 'app-usuario-lista',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, BuscadorComponent, VentanaErrorComponent],
  templateUrl: './usuario-lista.component.html',
  styleUrls: ['./usuario-lista.component.css']
})
export class UsuarioListaComponent implements OnInit, OnDestroy {
  private usuarioService = inject(UsuarioService);
  private consulta = inject(ConsultaIdentidadService);
  private fb = inject(FormBuilder);
  private rolService = inject(RolService);
  private destroyRef = inject(DestroyRef);
  notificationService = inject(NotificationService);

  avisoDocumento = signal('');
  errorDocumento = signal('');
  private ultimaConsulta = '';
  private documentoIncorrecto = false;
  private ultimoFiltro = '';

  rolesDisponibles = signal<any[]>([]);
  usuarios = signal<UsuarioResponseDTO[]>([]);
  private usuariosOriginales: UsuarioResponseDTO[] = [];
  cargando = signal<boolean>(true);
  eliminandoId = signal<number | null>(null);
  guardando = signal<boolean>(false);

  usuarioParaEditar = signal<UsuarioResponseDTO | null>(null);
  hidePassword = signal<boolean>(true);
  mostrarClave = signal(false);
  mostrarReglas = signal(false);
  private reglasTimer: ReturnType<typeof setTimeout> | null = null;

  usuarioForm: FormGroup = this.fb.group({
    idUsuario: [null],
    cuenta: ['', [Validators.required, Validators.minLength(4)]],
    nombresCompleto: ['', [Validators.required]],
    email: ['', [Validators.required, Validators.pattern(/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/)]],
    telefono: ['', [Validators.required, Validators.pattern(/^9[0-9]{8}$/)]],
    dni: ['', [Validators.required, Validators.pattern(/^[0-9]{8}$/)]],
    tipoContrato: [''],
    fecInicio: [''],
    fecFin: [''],
    estado: ['INACTIVO', [Validators.required]],
    clave: [''],
    confirmarClave: [''],
    codigoRol: ['VENDEDOR', [Validators.required]]
  });

  ngOnInit(): void {
    this.obtenerUsuarios();
    this.suscribirRefrescoAutomatico();
    this.suscribirVigenciaContrato();
    this.rolService
      .listar()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (data) => this.rolesDisponibles.set(data),
        error: (err: HttpErrorResponse) => {
          this.notificar(
            extraerMensajeError(err, 'No se pudieron cargar los roles.'),
            'error'
          );
        }
      });
  }

  private suscribirVigenciaContrato(): void {
    merge(
      this.usuarioForm.get('tipoContrato')?.valueChanges ?? of(null),
      this.usuarioForm.get('fecFin')?.valueChanges ?? of(null)
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        const tipo = this.usuarioForm.get('tipoContrato')?.value;
        const fin = this.usuarioForm.get('fecFin')?.value;

        if (tipo === 'PLAZO_FIJO' && fin && this.esFechaPasadaLima(fin)) {
          if (this.usuarioForm.get('estado')?.value === 'ACTIVO') {
            this.usuarioForm.get('estado')?.setValue('INACTIVO', { emitEvent: false });
            this.notificar(
              'La fecha de fin ya venció; el estado se cambió automáticamente a INACTIVO.',
              'success'
            );
          }
        }
      });
  }

  private esFechaPasadaLima(fechaIso: string): boolean {
    if (!fechaIso) return false;
    const hoyLima = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Lima',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    return fechaIso < hoyLima;
  }

  contratoVencidoActual(): boolean {
    const tipo = this.usuarioForm.get('tipoContrato')?.value ?? this.usuarioParaEditar()?.tipoContrato;
    const fin = this.usuarioForm.get('fecFin')?.value ?? this.usuarioParaEditar()?.fecFin;
    return this.esPersonal() && tipo === 'PLAZO_FIJO' && !!fin && this.esFechaPasadaLima(fin);
  }

  private suscribirRefrescoAutomatico(): void {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }

    merge(
      fromEvent(window, 'focus'),
      fromEvent(document, 'visibilitychange')
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (document.visibilityState === 'visible' && !this.guardando()) {
          this.obtenerUsuarios(false);
        }
      });
  }

  ngOnDestroy(): void {
    if (this.reglasTimer) {
      clearTimeout(this.reglasTimer);
      this.reglasTimer = null;
    }
  }

  private notificar(mensaje: string, tipo: TipoNotificacion = 'success', duracionMs = 3500): void {
    this.notificationService.mostrar(mensaje, tipo, duracionMs);
  }

  togglePasswordVisibility(): void {
    this.hidePassword.update((value) => !value);
  }

  soloNumerosDni(event: Event): void {
    const input = event.target as HTMLInputElement;
    const limpio = input.value.replace(/[^0-9]/g, '').slice(0, 8);
    this.usuarioForm.get('dni')?.setValue(limpio, { emitEvent: false });

    if (limpio.length !== 8 || limpio === this.ultimaConsulta) {
      return;
    }

    this.ultimaConsulta = limpio;
    this.errorDocumento.set('');
    this.avisoDocumento.set('Buscando datos...');

    this.consulta
      .dni(limpio)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (datos) => {
          if (!datos.nombreCompleto) {
            this.avisoDocumento.set('');
            this.documentoIncorrecto = true;
            this.usuarioForm.patchValue({ nombresCompleto: '' });
            this.errorDocumento.set('El DNI es incorrecto.');
            return;
          }
          this.documentoIncorrecto = false;
          this.usuarioForm.patchValue({ nombresCompleto: datos.nombreCompleto });
          this.avisoDocumento.set('Datos encontrados. Revise el nombre antes de guardar.');
        },
        error: (err: HttpErrorResponse) => {
          this.avisoDocumento.set('');
          this.documentoIncorrecto = true;
          this.usuarioForm.patchValue({ nombresCompleto: '' });
          this.errorDocumento.set(extraerMensajeError(err, 'El DNI es incorrecto.'));
        }
      });
  }

  nombreVisible(nombre: string): string {
    return enmascararNombre(nombre);
  }

  soloNumerosTelefono(event: Event): void {
    const input = event.target as HTMLInputElement;
    const limpio = input.value.replace(/[^0-9]/g, '').slice(0, 9);
    this.usuarioForm.get('telefono')?.setValue(limpio, { emitEvent: false });
  }

  esPersonal(): boolean {
    const rol = this.usuarioForm.value.codigoRol;
    return !!rol && rol !== 'ADMIN_SISTEMA';
  }

  activarReglas(): void {
    if (this.reglasTimer) {
      clearTimeout(this.reglasTimer);
      this.reglasTimer = null;
    }
    this.mostrarReglas.set(true);
  }

  ocultarReglas(): void {
    this.reglasTimer = setTimeout(() => this.mostrarReglas.set(false), 200);
  }

  tieneMinimo(valor: string): boolean {
    return (valor || '').length >= 8;
  }

  tieneMayuscula(valor: string): boolean {
    return /[A-Z]/.test(valor || '');
  }

  tieneNumero(valor: string): boolean {
    return /[0-9]/.test(valor || '');
  }

  tieneSimbolo(valor: string): boolean {
    return /[^A-Za-z0-9]/.test(valor || '');
  }

  claveSegura(valor: string): boolean {
    return (
      this.tieneMinimo(valor) &&
      this.tieneMayuscula(valor) &&
      this.tieneNumero(valor) &&
      this.tieneSimbolo(valor)
    );
  }

  filtrarUsuarios(termino: string): void {
    this.ultimoFiltro = termino.trim().toLowerCase();
    if (!this.ultimoFiltro) {
      this.usuarios.set(this.usuariosOriginales);
      return;
    }

    const resultados = this.usuariosOriginales.filter((usuario) => {
      const cuenta = usuario.cuenta?.toLowerCase() || '';
      const nombres = usuario.nombresCompleto?.toLowerCase() || '';
      const email = usuario.email?.toLowerCase() || '';
      const telefono = usuario.telefono?.toLowerCase() || '';
      const dni = usuario.dni?.toLowerCase() || '';
      const estado = usuario.estado?.toLowerCase() || '';
      return (
        cuenta.includes(this.ultimoFiltro) ||
        nombres.includes(this.ultimoFiltro) ||
        email.includes(this.ultimoFiltro) ||
        telefono.includes(this.ultimoFiltro) ||
        dni.includes(this.ultimoFiltro) ||
        estado.includes(this.ultimoFiltro)
      );
    });

    this.usuarios.set(resultados);
  }

  obtenerUsuarios(mostrarIndicador = true): void {
    if (mostrarIndicador) {
      this.cargando.set(true);
    }
    this.usuarioService
      .listarUsuarios()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (data) => {
          this.usuariosOriginales = (data ?? []).map((u) => ({
            ...u,
            estado: String(u.estado || '').trim().toUpperCase()
          }));
          this.filtrarUsuarios(this.ultimoFiltro);
          this.cargando.set(false);
        },
        error: (err: HttpErrorResponse) => {
          console.error('Error al consultar la Base de Datos:', err);
          if (mostrarIndicador) {
            this.notificar(
              extraerMensajeError(err, 'No se pudo obtener la lista de usuarios.'),
              'error'
            );
          }
          this.cargando.set(false);
        }
      });
  }

  prepararNuevoUsuario(): void {
    this.usuarioParaEditar.set(null);
    this.mostrarClave.set(false);
    this.documentoIncorrecto = false;
    this.ultimaConsulta = '';
    this.avisoDocumento.set('');
    this.errorDocumento.set('');
    this.usuarioForm.reset({ estado: 'INACTIVO', codigoRol: 'VENDEDOR' });
  }

  editarUsuario(usuario: UsuarioResponseDTO): void {
    const estadoNormalizado = String(usuario.estado || '').trim().toUpperCase();
    const contratoVencido =
      usuario.tipoContrato === 'PLAZO_FIJO' &&
      !!usuario.fecFin &&
      this.esFechaPasadaLima(usuario.fecFin);

    this.usuarioParaEditar.set({
      ...usuario,
      estado: contratoVencido && estadoNormalizado === 'ACTIVO' ? 'INACTIVO' : estadoNormalizado
    });
    this.mostrarClave.set(false);
    this.documentoIncorrecto = false;
    this.ultimaConsulta = usuario.dni || '';
    this.avisoDocumento.set('');
    this.errorDocumento.set('');

    let estadoInicial = estadoNormalizado === 'BLOQUEADO' ? '' : estadoNormalizado;
    if (contratoVencido && estadoInicial === 'ACTIVO') {
      estadoInicial = 'INACTIVO';
    }

    this.usuarioForm.patchValue(
      {
        idUsuario: usuario.idUsuario,
        cuenta: usuario.cuenta,
        nombresCompleto: usuario.nombresCompleto,
        email: usuario.email,
        telefono: usuario.telefono,
        dni: usuario.dni,
        tipoContrato: usuario.tipoContrato,
        fecInicio: usuario.fecInicio,
        fecFin: usuario.fecFin,
        codigoRol: usuario.codigoRol,
        estado: estadoInicial,
        clave: '',
        confirmarClave: ''
      },
      { emitEvent: false }
    );
  }

  guardarUsuario(): void {
    if (this.guardando()) {
      return;
    }

    if (this.documentoIncorrecto) {
      this.errorDocumento.set('El DNI es incorrecto.');
      this.notificar('El DNI ingresado no es válido.', 'error');
      return;
    }

    const email = (this.usuarioForm.value.email || '').trim();
    const telefono = (this.usuarioForm.value.telefono || '').trim();
    const dni = (this.usuarioForm.value.dni || '').trim();
    const tipo = this.usuarioForm.value.tipoContrato;
    const inicio = this.usuarioForm.value.fecInicio;
    const fin = this.usuarioForm.value.fecFin;

    if (!this.usuarioForm.value.cuenta?.trim()) {
      this.notificar('Ingrese la cuenta del usuario.', 'error');
      return;
    }
    if (!this.usuarioForm.value.nombresCompleto?.trim()) {
      this.notificar('Ingrese los nombres y apellidos.', 'error');
      return;
    }
    if (!this.usuarioForm.value.codigoRol) {
      this.notificar('Seleccione el rol.', 'error');
      return;
    }
    if (this.usuarioForm.value.estado !== 'ACTIVO' && this.usuarioForm.value.estado !== 'INACTIVO') {
      this.notificar('Elija Activo o Inactivo. El bloqueo lo pone el sistema, no este formulario.', 'error');
      return;
    }
    if (!/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(email)) {
      this.notificar('El correo debe llevar @ y punto.', 'error');
      return;
    }
    if (!/^9[0-9]{8}$/.test(telefono)) {
      this.notificar('El teléfono debe empezar con 9 y tener 9 dígitos.', 'error');
      return;
    }
    if (!/^[0-9]{8}$/.test(dni)) {
      this.notificar('El DNI debe tener 8 dígitos, solo números.', 'error');
      return;
    }
    if (this.esPersonal()) {
      if (!tipo) {
        this.notificar('Seleccione el tipo de contrato.', 'error');
        return;
      }
      if (!inicio) {
        this.notificar('Ingrese la fecha de inicio del contrato.', 'error');
        return;
      }
      if (tipo === 'PLAZO_FIJO' && !fin) {
        this.notificar('En plazo fijo debe ingresar la fecha de fin.', 'error');
        return;
      }
      if (tipo === 'PLAZO_FIJO' && fin && inicio && fin < inicio) {
        this.notificar('La fecha de fin no puede ser anterior a la de inicio.', 'error');
        return;
      }
    }

    const clave = this.usuarioForm.value.clave;
    const confirmar = this.usuarioForm.value.confirmarClave;

    if (clave && !this.claveSegura(clave)) {
      this.notificar('La clave no cumple los requisitos.', 'error');
      return;
    }
    if (clave && clave !== confirmar) {
      this.notificar('Las claves no coinciden.', 'error');
      return;
    }

    let estadoFinal = String(this.usuarioForm.value.estado || '').trim().toUpperCase();
    const contratoVencido =
      this.esPersonal() && tipo === 'PLAZO_FIJO' && !!fin && this.esFechaPasadaLima(fin);

    if (contratoVencido && estadoFinal === 'ACTIVO') {
      estadoFinal = 'INACTIVO';
      this.usuarioForm.get('estado')?.setValue('INACTIVO', { emitEvent: false });
    }

    const datosUsuario = {
      ...this.usuarioForm.value,
      estado: estadoFinal,
      email,
      telefono,
      dni
    };

    this.guardando.set(true);

    if (this.usuarioParaEditar()) {
      this.usuarioService
        .actualizarUsuario(datosUsuario.idUsuario, datosUsuario)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: () => {
            this.guardando.set(false);
            this.cerrarModal();
            this.notificar(
              contratoVencido
                ? 'Usuario actualizado en estado INACTIVO porque su contrato ya venció.'
                : this.mensajeSegunEstado(datosUsuario.estado, false),
              'success'
            );
            this.obtenerUsuarios();
          },
          error: (err: HttpErrorResponse) => {
            this.guardando.set(false);
            this.notificar(extraerMensajeError(err, 'No se guardó el usuario.'), 'error');
          }
        });
    } else {
      this.usuarioService
        .crearUsuario(datosUsuario)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: () => {
            this.guardando.set(false);
            this.cerrarModal();
            this.notificar(
              contratoVencido
                ? 'Usuario creado en estado INACTIVO porque su contrato ya venció.'
                : this.mensajeSegunEstado(datosUsuario.estado, true),
              'success'
            );
            this.obtenerUsuarios();
          },
          error: (err: HttpErrorResponse) => {
            this.guardando.set(false);
            this.notificar(extraerMensajeError(err, 'No se guardó el usuario.'), 'error');
          }
        });
    }
  }

  private mensajeSegunEstado(estado: string, esNuevo: boolean): string {
    if (esNuevo) {
      return 'Usuario creado. Se envió el correo de activación.';
    }
    if (estado === 'INACTIVO') {
      return 'Usuario inactivo. Debe comunicarse con el administrador del negocio.';
    }
    if (estado === 'BLOQUEADO') {
      return 'Usuario bloqueado. Debe comunicarse con el área de sistemas.';
    }
    return '¡Usuario actualizado exitosamente!';
  }

  eliminarUsuario(idUsuario: number | undefined): void {
    if (!idUsuario || this.eliminandoId() !== null) {
      return;
    }

    if (!confirm('¿Está seguro de eliminar este usuario?')) {
      return;
    }

    this.eliminandoId.set(idUsuario);

    this.usuarioService
      .eliminarUsuario(idUsuario)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.usuariosOriginales = this.usuariosOriginales.filter(
            (u) => u.idUsuario !== idUsuario
          );
          this.filtrarUsuarios(this.ultimoFiltro);
          this.eliminandoId.set(null);
          this.notificar('Usuario eliminado exitosamente.', 'delete');
          this.obtenerUsuarios(false);
        },
        error: (err: HttpErrorResponse) => {
          console.error('Error al eliminar usuario:', err);
          this.eliminandoId.set(null);
          this.notificar(
            extraerMensajeError(
              err,
              'No se pudo eliminar el usuario. Verifique si tiene registros asociados.'
            ),
            'error'
          );
        }
      });
  }

  resetearFormulario(): void {
    this.usuarioForm.reset({
      idUsuario: this.usuarioParaEditar()?.idUsuario || null,
      estado: 'INACTIVO',
      codigoRol: 'VENDEDOR'
    });
  }

  reenviarActivacion(): void {
    const id = this.usuarioParaEditar()?.idUsuario;
    if (!id) {
      return;
    }
    if (this.contratoVencidoActual()) {
      this.notificar(
        'No se puede reenviar correo de activación porque el contrato ya venció.',
        'error'
      );
      return;
    }
    this.usuarioService
      .reenviarActivacion(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () =>
          this.notificar(
            'El correo de activación fue enviado. Revise la bandeja de entrada.',
            'success'
          ),
        error: (err: HttpErrorResponse) =>
          this.notificar(
            extraerMensajeError(err, 'No se pudo reenviar.'),
            'error'
          )
      });
  }

  private cerrarModal(): void {
    const modalElement = document.getElementById('modalRegistroUsuario');
    if (modalElement) {
      const modal =
        bootstrap.Modal.getInstance(modalElement) || new bootstrap.Modal(modalElement);
      modal.hide();
    }
  }
}