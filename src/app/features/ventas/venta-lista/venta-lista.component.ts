import {
  AfterViewInit,
  Component,
  DestroyRef,
  ElementRef,
  OnDestroy,
  OnInit,
  ViewChild,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { BuscadorComponent } from '../../../shared/components/buscador/buscador.component';
import { extraerMensajeError } from '../../../shared/utils/http-error.util';
import { enmascararNombre } from '../../../shared/utils/privacidad.util';
import { NotificationService } from '../../../core/services/notification.service';
import { AuthService } from '../../../core/services/auth.service';
import { CajaService } from '../../caja/caja.service';
import { CajaComponent } from '../../caja/caja.component';
import { ClienteService } from '../../clientes/servicios/cliente.service';
import { ProductoService } from '../../productos/servicios/producto.service';
import { Cliente } from '../../clientes/modelos/cliente.model';
import { Producto } from '../../productos/modelos/producto.model';
import { EstadoVenta, OpcionVenta, VentaDetalle, VentaResumen } from '../modelos/venta.model';
import { VentaService } from '../servicios/venta.service';
import { VentaDetalleComponent } from '../venta-detalle/venta-detalle.component';
import { VentaFormComponent } from '../venta-form/venta-form.component';
import { ROLES_ADMIN_NEGOCIO, ROLES_CONSULTAR, ROLES_REGISTRAR, claseEstado } from '../venta-reglas';

type FiltroEstado = 'TODOS' | EstadoVenta;
type FiltroPago = 'TODOS' | 'EFECTIVO' | 'BILLETERA' | 'TRANSFERENCIA' | 'TARJETA';
type FiltroDoc = 'TODOS' | 'DNI' | 'RUC';
type VistaVentana = 'form' | 'detalle' | null;

@Component({
  selector: 'app-venta-lista',
  standalone: true,
  imports: [CommonModule, FormsModule, CajaComponent, BuscadorComponent, VentaFormComponent, VentaDetalleComponent],
  templateUrl: './venta-lista.component.html',
  styleUrls: ['./venta-lista.component.css']
})
export class VentaListaComponent implements OnInit, AfterViewInit, OnDestroy {
  nombreProtegido(nombre: string): string {
    return enmascararNombre(nombre);
  }

  private readonly ventaService = inject(VentaService);
  private readonly clienteService = inject(ClienteService);
  private readonly productoService = inject(ProductoService);
  private readonly authService = inject(AuthService);
  private readonly notificacion = inject(NotificationService);
  private readonly cajaService = inject(CajaService);
  private readonly destroyRef = inject(DestroyRef);

  // Mismos roles que SecurityConfig: el gerente solo consulta y el precio lo cambia el administrador del negocio
  readonly puedeConsultar = this.authService.tieneRol(ROLES_CONSULTAR);
  readonly puedeRegistrar = this.authService.tieneRol(ROLES_REGISTRAR);
  readonly esAdminNegocio = this.authService.tieneRol(ROLES_ADMIN_NEGOCIO);
  // El vendedor trabaja en su caja. No ve el historial de todas las cajas ni las ventas de los demás.
  readonly cuenta = this.authService.usuarioActual;
  readonly esSoloVendedor = this.authService.tieneRol(['VENDEDOR', 'ROLE_VENDEDOR'])
    && !this.authService.tieneRol(['ADMIN_SISTEMA', 'ROLE_ADMIN_SISTEMA', 'ADMIN_NEGOCIO', 'ROLE_ADMIN_NEGOCIO', 'GERENTE', 'ROLE_GERENTE']);

  readonly claseEstado = claseEstado;

  // Para cobrar hay que tener la caja del turno abierta (las proformas no la necesitan)
  readonly caja = this.cajaService.cajaAbierta;
  cajaConsultada = signal<boolean>(false);

  // Pestañas de la pantalla: las ventas, la caja del turno y el historial de cajas.
  // El vendedor empieza en "Mi caja" y solo pasa a vender cuando la abrió.
  pestana = signal<'ventas' | 'caja' | 'cajas'>(
    this.puedeRegistrar && !this.esAdminNegocio && !this.caja() ? 'caja' : 'ventas');
  ventasBloqueadas = computed(() =>
    this.puedeRegistrar && !this.esAdminNegocio && (!this.caja() || !!this.caja()?.deOtroDia));

  ventas = signal<VentaResumen[]>([]);
  clientes = signal<Cliente[]>([]);
  productos = signal<Producto[]>([]);
  metodos = signal<OpcionVenta[]>([]);
  tiposComp = signal<OpcionVenta[]>([]);
  cargando = signal<boolean>(false);
  cargaInicial = signal<boolean>(true);
  errorFechas = signal<string>('');
  termino = signal<string>('');
  filtroEstado = signal<FiltroEstado>('TODOS');
  filtroPago = signal<FiltroPago>('TODOS');
  readonly filtrosPago: { id: FiltroPago; etiqueta: string }[] = [
    { id: 'TODOS', etiqueta: 'Todos los pagos' },
    { id: 'EFECTIVO', etiqueta: 'Efectivo' },
    { id: 'BILLETERA', etiqueta: 'Yape / Plin' },
    { id: 'TRANSFERENCIA', etiqueta: 'Transferencia' },
    { id: 'TARJETA', etiqueta: 'Tarjeta' }
  ];
  filtroDoc = signal<FiltroDoc>('TODOS');
  readonly filtrosDoc: { id: FiltroDoc; etiqueta: string }[] = [
    { id: 'DNI', etiqueta: 'DNI' },
    { id: 'RUC', etiqueta: 'RUC' }
  ];
  descargandoId = signal<number | null>(null);

  // Rango de fechas del listado (vacío = últimas ventas)
  desde = '';
  hasta = '';

  // La ventana muestra el formulario o el detalle de una venta
  vista = signal<VistaVentana>(null);
  ventaActual = signal<VentaDetalle | null>(null);

  @ViewChild('ventanaVenta') private ventanaVenta?: ElementRef<HTMLElement>;
  private ventana: any = null;
  private readonly alOcultarVentana = () => {
    this.vista.set(null);
    this.ventaActual.set(null);
  };
  // Al abrir una venta nueva, ningún campo queda con el cursor.
  private readonly alMostrarVentana = () => {
    if (this.ventaActual()) return;
    const activo = document.activeElement;
    if (activo instanceof HTMLElement && this.ventanaVenta?.nativeElement.contains(activo)) {
      activo.blur();
    }
  };

  catalogosListos = computed(() =>
    this.clientes().length > 0 && this.productos().length > 0 && this.metodos().length > 0 && this.tiposComp().length > 0);

  resumen = computed(() => {
    const lista = this.ventas();
    const confirmadas = lista.filter(v => v.estado === 'CONFIRMADA');
    return {
      confirmadas: confirmadas.length,
      vendido: confirmadas.reduce((suma, v) => suma + Number(v.totTotal), 0),
      borradores: lista.filter(v => v.estado === 'BORRADOR').length,
      anuladas: lista.filter(v => v.estado === 'ANULADA').length
    };
  });

  // Lo cobrado por cada medio de pago, para cuadrar la caja con las ventas que se están mostrando
  cajaPorMetodo = computed(() => {
    const caja = new Map<string, { metodo: string; ventas: number; total: number }>();
    for (const v of this.ventas()) {
      if (v.estado !== 'CONFIRMADA') continue;
      const fila = caja.get(v.metodo) ?? { metodo: v.metodo, ventas: 0, total: 0 };
      fila.ventas += 1;
      fila.total += Number(v.totTotal);
      caja.set(v.metodo, fila);
    }
    return [...caja.values()].sort((a, b) => b.total - a.total);
  });

  ventasFiltradas = computed(() => {
    const t = this.termino().trim().toLowerCase();
    const estado = this.filtroEstado();
    const pago = this.filtroPago();
    const doc = this.filtroDoc();
    return this.ventas().filter(v => {
      const coincideTexto = !t ||
        v.numero.toLowerCase().includes(t) ||
        v.cliente.toLowerCase().includes(t) ||
        (v.docCliente ?? '').toLowerCase().includes(t) ||
        (v.comprobante ?? '').toLowerCase().includes(t) ||
        (v.usuario ?? '').toLowerCase().includes(t);
      return coincideTexto
        && (estado === 'TODOS' || v.estado === estado)
        && this.coincidePago(v.metodo, pago)
        && this.coincideDoc(v.docCliente, doc);
    });
  });

  ngOnInit(): void {
    // Un rol sin acceso que escribe la dirección a mano no llega a pedir nada al backend
    if (!this.puedeConsultar) return;

    if (this.esSoloVendedor) {
      this.desde = this.hoy();
      this.hasta = this.hoy();
    }
    this.cargarVentas();
    this.ventaService
      .tiposComprobante()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (lista) => this.tiposComp.set(lista),
        error: () => this.tiposComp.set([])
      });

    if (!this.puedeRegistrar) return;

    this.revisarCaja();
    this.ventaService
      .metodos()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (lista) => this.metodos.set(lista),
        error: () => this.metodos.set([])
      });
    this.cargarClientes();
    this.cargarProductos();
  }

  ngAfterViewInit(): void {
    const elemento = this.ventanaVenta?.nativeElement;
    if (!elemento) return;
    this.ventana = (window as any).bootstrap?.Modal?.getOrCreateInstance(elemento);
    // La barra de desplazamiento está en el body. Al abrir la ventana se oculta y, sin reservar
    // su lugar, toda la página se ensancha 15 px detrás del fondo oscuro
    document.body.style.setProperty('scrollbar-gutter', 'stable');
    // El contenido se quita al terminar de cerrarse: así la ventana no se encoge mientras desaparece
    elemento.addEventListener('hidden.bs.modal', this.alOcultarVentana);
    elemento.addEventListener('shown.bs.modal', this.alMostrarVentana);
  }

  // Si se sale de la pantalla con la ventana abierta, no debe quedar el fondo oscuro
  ngOnDestroy(): void {
    this.ventanaVenta?.nativeElement.removeEventListener('hidden.bs.modal', this.alOcultarVentana);
    this.ventanaVenta?.nativeElement.removeEventListener('shown.bs.modal', this.alMostrarVentana);
    this.ventana?.dispose();
    document.body.classList.remove('modal-open');
    document.body.style.removeProperty('overflow');
    document.body.style.removeProperty('padding-right');
    document.body.style.removeProperty('scrollbar-gutter');
  }

  // Las filas se mantienen mientras se actualiza: la tabla no se vacía ni salta
  cargarVentas(): void {
    this.errorFechas.set('');
    if (this.desde && this.hasta && this.desde > this.hasta) {
      this.errorFechas.set('"Desde" no puede ser posterior a "Hasta".');
      return;
    }
    this.cargando.set(true);
    this.ventaService
      .listar(this.desde, this.hasta)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (data) => {
          this.ventas.set(data);
          this.cargando.set(false);
          this.cargaInicial.set(false);
        },
        error: (err: HttpErrorResponse) => {
          this.notificacion.mostrar(this.mensajeDeCarga(err), 'error');
          this.cargando.set(false);
          this.cargaInicial.set(false);
        }
      });
  }

  // Este rol sí puede consultar: un 403 aquí significa que la sesión ya no existe en el servidor
  private mensajeDeCarga(err: HttpErrorResponse): string {
    return err.status === 403
      ? 'Su sesión venció. Cierre sesión y vuelva a ingresar.'
      : extraerMensajeError(err, 'No se pudo cargar las ventas.');
  }

  private cargarClientes(): void {
    this.clienteService
      .obtenerClientesActivos()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (lista) => this.clientes.set(lista),
        error: () => this.clientes.set([])
      });
  }

  recargarClientesVenta(): void {
    this.cargarClientes();
  }

  // El stock cambia con cada venta: se vuelve a pedir para mostrarlo al día
  private cargarProductos(): void {
    this.productoService
      .obtenerProductosActivos()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (lista) => this.productos.set(lista),
        error: () => this.productos.set([])
      });
  }

  // El vendedor no trabaja sin caja: si no la abrió, se queda en "Mi caja" con la apertura.
  // El administrador puede revisar ventas sin abrir caja; solo se le avisa que no podrá cobrar.
  private revisarCaja(): void {
    this.cajaService
      .actual()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (r) => {
          this.cajaConsultada.set(true);
          if (r.abierta && this.pestana() === 'caja') this.pestana.set('ventas');
          if (!r.abierta && this.ventasBloqueadas()) this.pestana.set('caja');
        },
        error: () => this.cajaConsultada.set(true)
      });
  }

  elegirPestana(p: 'ventas' | 'caja' | 'cajas'): void {
    if (p === 'cajas' && this.esSoloVendedor) return;
    if (p === 'ventas' && this.ventasBloqueadas()) return;
    this.pestana.set(p);
    if (p === 'ventas') this.cargarVentas();
  }

  // Desde Mi caja se abre directamente la ventana de la venta nueva.
  venderDesdeCaja(): void {
    if (this.ventasBloqueadas()) {
      this.pestana.set('caja');
      return;
    }
    this.elegirPestana('ventas');
    setTimeout(() => this.nuevaVenta());
  }

  // Recién abierta la caja, el vendedor pasa directo a vender
  alAbrirCaja(): void {
    this.pestana.set('ventas');
    this.cargarVentas();
    this.cargarProductos();
  }

  filtrarVentas(termino: string): void {
    this.termino.set(termino);
  }

  // Si se vuelve a tocar el mismo filtro, se quita y vuelve a "todos"
  elegirFiltro(estado: FiltroEstado): void {
    this.filtroEstado.set(this.filtroEstado() === estado ? 'TODOS' : estado);
  }

  elegirPago(pago: FiltroPago): void {
    this.filtroPago.set(this.filtroPago() === pago ? 'TODOS' : pago);
  }

  elegirDoc(doc: FiltroDoc): void {
    this.filtroDoc.set(this.filtroDoc() === doc ? 'TODOS' : doc);
  }

  tipoComprobante(v: VentaResumen): string {
    const numero = v.comprobante ?? '';
    if (numero.startsWith('F')) return 'Factura';
    if (numero.startsWith('B')) return 'Boleta';
    return 'Sin comprobante';
  }

  private coincidePago(metodo: string, filtro: FiltroPago): boolean {
    if (filtro === 'TODOS') return true;
    const nombre = (metodo ?? '').toLowerCase();
    if (filtro === 'EFECTIVO') return nombre.includes('efectivo');
    if (filtro === 'BILLETERA') return nombre.includes('yape') || nombre.includes('plin');
    if (filtro === 'TRANSFERENCIA') return nombre.includes('transfer');
    return nombre.includes('tarjeta');
  }

  private coincideDoc(docCliente: string, filtro: FiltroDoc): boolean {
    if (filtro === 'TODOS') return true;
    return (docCliente ?? '').toUpperCase().startsWith(filtro);
  }

  esHoy(): boolean {
    return !!this.desde && this.desde === this.hasta && this.desde === this.hoy();
  }

  verHoy(): void {
    this.desde = this.hoy();
    this.hasta = this.hoy();
    this.cargarVentas();
  }

  limpiarFechas(): void {
    this.desde = '';
    this.hasta = '';
    this.cargarVentas();
  }

  descripcionPeriodo(): string {
    if (this.esHoy()) return 'de hoy';
    return this.desde || this.hasta ? 'del rango elegido' : 'de las últimas registradas';
  }

  // ---------------------------------------------------------- ventana

  nuevaVenta(): void {
    this.ventaActual.set(null);
    this.vista.set('form');
    this.cargarClientes();
    this.cargarProductos();
    this.ventana?.show();
  }

  verDetalle(v: VentaResumen): void {
    if (!v?.idVenta) return;
    this.ventaService
      .obtener(v.idVenta)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (d) => {
          this.ventaActual.set(d);
          this.vista.set('detalle');
          this.ventana?.show();
        },
        error: (err: HttpErrorResponse) =>
          this.notificacion.mostrar(extraerMensajeError(err, 'No se pudo abrir la venta.'), 'error')
      });
  }

  editarBorrador(d: VentaDetalle): void {
    this.ventaActual.set(d);
    this.vista.set('form');
    this.cargarClientes();
    this.cargarProductos();
  }

  // Al cancelar la edición de un borrador se vuelve a su detalle; una venta nueva cierra la ventana
  cancelarFormulario(): void {
    if (this.ventaActual()) {
      this.vista.set('detalle');
    } else {
      this.cerrarVentana();
    }
  }

  cerrarVentana(): void {
    this.ventana?.hide();
  }

  alGuardarBorrador(v: VentaDetalle): void {
    this.notificacion.mostrar(`Venta ${v.numero} guardada en borrador. El stock todavía no cambia.`, 'success');
    this.mostrarResultado(v);
  }

  // Tras cobrar se muestra el detalle y se descarga el voucher para entregarlo al cliente
  alCobrar(v: VentaDetalle): void {
    this.notificacion.mostrar(`Venta ${v.numero} cobrada. Se emitió ${v.comprobante?.numeroCompleto ?? ''}.`, 'success');
    this.mostrarResultado(v);
    this.bajarPdf(v.idVenta, v.comprobante?.numeroCompleto, v.numero);
  }

  // No se usa el tipo 'delete' porque su título es "Eliminado" y una venta anulada no se borra
  alAnular(v: VentaDetalle): void {
    this.notificacion.mostrar(`Venta ${v.numero} anulada.`, 'success');
    this.mostrarResultado(v);
  }

  private mostrarResultado(v: VentaDetalle): void {
    this.ventaActual.set(v);
    this.vista.set('detalle');
    this.cargarVentas();
    this.cargarProductos();
  }

  // ---------------------------------------------------------- comprobante

  tienePdf(v: VentaResumen): boolean {
    return !!v.comprobante || v.estado === 'BORRADOR';
  }

  descargarDesdeFila(v: VentaResumen): void {
    if (!v?.idVenta) return;
    this.bajarPdf(v.idVenta, v.comprobante, v.numero);
  }

  private bajarPdf(id: number, comprobante: string | null | undefined, numero: string): void {
    this.descargandoId.set(id);
    this.ventaService
      .guardarPdf(id, comprobante, numero)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => this.descargandoId.set(null),
        error: (err: HttpErrorResponse) => {
          this.descargandoId.set(null);
          this.notificacion.mostrar(extraerMensajeError(err, 'No se pudo descargar el comprobante.'), 'error');
        }
      });
  }

  private hoy(): string {
    const d = new Date();
    const mes = String(d.getMonth() + 1).padStart(2, '0');
    const dia = String(d.getDate()).padStart(2, '0');
    return `${d.getFullYear()}-${mes}-${dia}`;
  }
}