import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { BuscadorComponent } from '../../../shared/components/buscador/buscador.component';
import { extraerMensajeError } from '../../../shared/utils/http-error.util';
import { descargarExcel, hoyIso, imprimirPdf, rangoMes, rangoSemana } from '../../../shared/utils/exportar.util';
import { NotificationService } from '../../../core/services/notification.service';
import { AuthService } from '../../../core/services/auth.service';
import { ProveedorService } from '../../proveedores/servicios/proveedor.service';
import { ProductoService } from '../../productos/servicios/producto.service';
import { Proveedor } from '../../proveedores/modelos/proveedor.model';
import { Producto } from '../../productos/modelos/producto.model';
import { CompraDetalle, CompraRequest, CompraResumen, EstadoCompra } from '../modelos/compra.model';
import { CompraService } from '../servicios/compra.service';

// Una línea del formulario: un producto, cuántas unidades y a qué costo
interface LineaForm {
  idProducto: number | null;
  cantidad: number;
  costoUnit: number;
  busquedaProducto: string;
  menuProductoAbierto: boolean;
  indiceProductoActivo: number;
  avisoFlotante: string;
}

const IGV = 0.18;

@Component({
  selector: 'app-compra-lista',
  standalone: true,
  imports: [CommonModule, FormsModule, BuscadorComponent],
  templateUrl: './compra-lista.component.html',
  styleUrls: ['./compra-lista.component.css']
})
export class CompraListaComponent implements OnInit {
  private readonly compraService = inject(CompraService);
  private readonly proveedorService = inject(ProveedorService);
  private readonly productoService = inject(ProductoService);
  private readonly notificacion = inject(NotificationService);
  private readonly authService = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);

  // El gerente solo consulta: no registra, confirma ni anula (igual que SecurityConfig del backend)
  readonly puedeGestionar = this.authService.tieneRol([
    'ADMIN_NEGOCIO', 'ROLE_ADMIN_NEGOCIO', 'ALMACENERO', 'ROLE_ALMACENERO', 'MOD_COMPRAS'
  ]);
  // El almacén registra la compra. Anular un borrador viejo queda para el administrador del negocio.
  readonly puedeAnular = this.authService.tieneRol([
    'ADMIN_SISTEMA', 'ROLE_ADMIN_SISTEMA', 'ADMIN_NEGOCIO', 'ROLE_ADMIN_NEGOCIO'
  ]);

  compras = signal<CompraResumen[]>([]);
  proveedores = signal<Proveedor[]>([]);
  productos = signal<Producto[]>([]);
  cargando = signal<boolean>(false);
  guardando = signal<boolean>(false);
  termino = signal<string>('');
  filtroEstado = signal<'TODOS' | EstadoCompra>('TODOS');
  filtroProveedor = signal<string>('');   // vacío = todos los proveedores
  filtroTipoDoc = signal<string>('');     // vacío = todos los tipos de documento
  filtroUsuario = signal<string>('');     // vacío = todos los usuarios
  desde = signal<string>('');             // fecha en formato AAAA-MM-DD
  hasta = signal<string>('');

  mostrandoForm = signal<boolean>(false);
  detalle = signal<CompraDetalle | null>(null);

  // Datos del formulario "Nueva compra"
  idProveedor: number | null = null;
  busquedaProveedor = '';
  menuProveedorAbierto = false;
  indiceProveedorActivo = 0;
  fecCompra = this.hoy();
  tipoDoc = 'FACTURA';
  numDoc = '';
  observacion = '';
  lineas: LineaForm[] = [];

  // Proveedores que aparecen en las compras (para el filtro desplegable)
  proveedoresEnLista = computed(() =>
    [...new Set(this.compras().map(c => c.proveedor))].sort((a, b) => a.localeCompare(b))
  );

  // Usuarios que registraron compras (para el filtro desplegable)
  usuariosEnLista = computed(() =>
    [...new Set(this.compras().map(c => c.usuario ?? '').filter(u => u))].sort((a, b) => a.localeCompare(b))
  );

  hayFiltros = computed(() =>
    this.filtroEstado() !== 'TODOS' || !!this.filtroProveedor() || !!this.filtroTipoDoc() ||
    !!this.filtroUsuario() || !!this.desde() || !!this.hasta()
  );

  // Compras que se ven en la tabla (según buscador, estado, proveedor y fechas)
  comprasFiltradas = computed(() => {
    const t = this.termino().trim().toLowerCase();
    const estado = this.filtroEstado();
    const prov = this.filtroProveedor();
    const tipoDoc = this.filtroTipoDoc();
    const usuario = this.filtroUsuario();
    const d = this.desde();
    const h = this.hasta();

    return this.compras().filter(c => {
      const coincideTexto = !t ||
        c.numero.toLowerCase().includes(t) ||
        c.proveedor.toLowerCase().includes(t) ||
        (c.numDoc ?? '').toLowerCase().includes(t) ||
        (c.usuario ?? '').toLowerCase().includes(t);
      const coincideEstado = estado === 'TODOS' || c.estado === estado;
      const coincideProveedor = !prov || c.proveedor === prov;
      const coincideTipoDoc = !tipoDoc || c.tipoDoc === tipoDoc;
      const coincideUsuario = !usuario || c.usuario === usuario;
      const dia = (c.fecCompra ?? '').substring(0, 10);   // AAAA-MM-DD
      const coincideDesde = !d || dia >= d;
      const coincideHasta = !h || dia <= h;
      return coincideTexto && coincideEstado && coincideProveedor && coincideTipoDoc &&
        coincideUsuario && coincideDesde && coincideHasta;
    });
  });

  // Resumen de lo que se ve: cuántas compras y cuánto suman las confirmadas
  resumenFiltrado = computed(() => {
    const lista = this.comprasFiltradas();
    const confirmadas = lista.filter(c => c.estado === 'CONFIRMADA');
    return {
      cantidad: lista.length,
      confirmadas: confirmadas.length,
      totalConfirmado: confirmadas.reduce((suma, c) => suma + Number(c.totTotal ?? 0), 0)
    };
  });

  ngOnInit(): void {
    this.cargarCompras();
    this.proveedorService
      .obtenerProveedoresActivos()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (lista) => this.proveedores.set(lista),
        error: () => this.proveedores.set([])
      });
    this.productoService
      .obtenerProductosActivos()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (lista) => this.productos.set(lista),
        error: () => this.productos.set([])
      });
  }

  cargarCompras(): void {
    this.cargando.set(true);
    this.compraService
      .listar()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (data) => {
          this.compras.set(data);
          this.cargando.set(false);
        },
        error: (err: HttpErrorResponse) => {
          this.notificacion.mostrar(extraerMensajeError(err, 'No se pudo cargar las compras.'), 'error');
          this.cargando.set(false);
        }
      });
  }

  filtrarCompras(termino: string): void {
    this.termino.set(termino);
  }

  cambiarEstado(event: Event): void {
    this.filtroEstado.set((event.target as HTMLSelectElement).value as 'TODOS' | EstadoCompra);
  }

  cambiarProveedor(event: Event): void {
    this.filtroProveedor.set((event.target as HTMLSelectElement).value);
  }

  cambiarDesde(event: Event): void {
    this.desde.set((event.target as HTMLInputElement).value);
  }

  cambiarHasta(event: Event): void {
    this.hasta.set((event.target as HTMLInputElement).value);
  }

  cambiarTipoDoc(event: Event): void {
    this.filtroTipoDoc.set((event.target as HTMLSelectElement).value);
  }

  cambiarUsuario(event: Event): void {
    this.filtroUsuario.set((event.target as HTMLSelectElement).value);
  }

  rangoHoy(): void {
    this.desde.set(hoyIso());
    this.hasta.set(hoyIso());
  }

  rangoEstaSemana(): void {
    const r = rangoSemana();
    this.desde.set(r.desde);
    this.hasta.set(r.hasta);
  }

  rangoEsteMes(): void {
    const r = rangoMes();
    this.desde.set(r.desde);
    this.hasta.set(r.hasta);
  }

  limpiarFiltros(): void {
    this.filtroEstado.set('TODOS');
    this.filtroProveedor.set('');
    this.filtroTipoDoc.set('');
    this.filtroUsuario.set('');
    this.desde.set('');
    this.hasta.set('');
  }

  // ---------------------------------------------------------- buscadores de proveedor y producto

  etiquetaProveedor(p: Proveedor): string {
    return p.num_doc ? `${p.razon_social} (${p.num_doc})` : p.razon_social;
  }

  filtrarProveedores(): Proveedor[] {
    const digitos = this.busquedaProveedor.replace(/\D/g, '');
    if (!digitos || this.idProveedor !== null) return [];
    return this.proveedores().filter(p =>
      p.tipo_doc === 'RUC' && (p.num_doc ?? '').includes(digitos)
    ).slice(0, 25);
  }

  onBuscarProveedorChange(valor: string): void {
    const digitos = valor.replace(/\D/g, '').slice(0, 11);
    this.busquedaProveedor = digitos;
    this.idProveedor = null;
    this.menuProveedorAbierto = digitos.length > 0;
    this.indiceProveedorActivo = 0;
  }

  onKeyDownProveedor(event: KeyboardEvent): void {
    const opciones = this.filtrarProveedores();
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!this.menuProveedorAbierto) {
        this.menuProveedorAbierto = true;
        this.indiceProveedorActivo = 0;
        return;
      }
      if (opciones.length > 0) {
        this.indiceProveedorActivo = (this.indiceProveedorActivo + 1) % opciones.length;
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!this.menuProveedorAbierto) {
        this.menuProveedorAbierto = true;
        this.indiceProveedorActivo = Math.max(0, opciones.length - 1);
        return;
      }
      if (opciones.length > 0) {
        this.indiceProveedorActivo = (this.indiceProveedorActivo - 1 + opciones.length) % opciones.length;
      }
    } else if (event.key === 'Enter' && this.menuProveedorAbierto && opciones.length > 0) {
      event.preventDefault();
      const elegido = opciones[this.indiceProveedorActivo] ?? opciones[0];
      if (elegido) {
        this.seleccionarProveedor(elegido);
      }
    } else if (event.key === 'Escape') {
      this.menuProveedorAbierto = false;
    }
  }

  seleccionarProveedor(p: Proveedor): void {
    this.idProveedor = p.id_proveedor ?? null;
    this.busquedaProveedor = this.etiquetaProveedor(p);
    this.menuProveedorAbierto = false;
    this.indiceProveedorActivo = 0;
  }

  limpiarProveedor(): void {
    this.idProveedor = null;
    this.busquedaProveedor = '';
    this.menuProveedorAbierto = true;
    this.indiceProveedorActivo = 0;
  }

  cerrarMenuProveedorConRetraso(): void {
    setTimeout(() => {
      this.menuProveedorAbierto = false;
    }, 150);
  }

  filtrarProductos(texto: string, linea?: LineaForm): Producto[] {
    const lista = this.productos();
    const q = (texto ?? '').trim().toLowerCase();
    if (!q || (linea && linea.idProducto !== null)) return [];
    return lista.filter(p =>
      (p.codigo ?? '').toLowerCase().includes(q) ||
      (p.nombre ?? '').toLowerCase().includes(q)
    ).slice(0, 25);
  }

  onBuscarProductoChange(linea: LineaForm, valor: string): void {
    linea.busquedaProducto = valor;
    linea.idProducto = null;
    linea.avisoFlotante = '';
    linea.menuProductoAbierto = valor.trim().length > 0;
    linea.indiceProductoActivo = 0;
  }

  onKeyDownProducto(event: KeyboardEvent, linea: LineaForm): void {
    const opciones = this.filtrarProductos(linea.busquedaProducto, linea);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!linea.menuProductoAbierto) {
        linea.menuProductoAbierto = true;
        linea.indiceProductoActivo = 0;
        return;
      }
      if (opciones.length > 0) {
        linea.indiceProductoActivo = (linea.indiceProductoActivo + 1) % opciones.length;
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!linea.menuProductoAbierto) {
        linea.menuProductoAbierto = true;
        linea.indiceProductoActivo = Math.max(0, opciones.length - 1);
        return;
      }
      if (opciones.length > 0) {
        linea.indiceProductoActivo = (linea.indiceProductoActivo - 1 + opciones.length) % opciones.length;
      }
    } else if (event.key === 'Enter' && linea.menuProductoAbierto && opciones.length > 0) {
      event.preventDefault();
      const elegido = opciones[linea.indiceProductoActivo] ?? opciones[0];
      if (elegido) {
        this.seleccionarProducto(linea, elegido);
      }
    } else if (event.key === 'Escape') {
      linea.menuProductoAbierto = false;
    }
  }

  private mostrarAvisoEnLinea(linea: LineaForm, mensaje: string): void {
    linea.avisoFlotante = mensaje;
    setTimeout(() => {
      if (linea.avisoFlotante === mensaje) {
        linea.avisoFlotante = '';
      }
    }, 3500);
  }

  seleccionarProducto(linea: LineaForm, p: Producto): void {
    const raw = p as any;
    const nuevoId = Number(raw.idProducto ?? raw.id_producto);
    const lineaExistente = this.lineas.find(
      l => l !== linea && l.idProducto !== null && Number(l.idProducto) === nuevoId
    );

    if (lineaExistente) {
      linea.menuProductoAbierto = false;
      linea.indiceProductoActivo = 0;
      this.mostrarAvisoEnLinea(
        lineaExistente,
        'Este producto ya está agregado aquí; sume la cantidad en esta fila.'
      );
      return;
    }

    linea.avisoFlotante = '';
    linea.idProducto = Number.isNaN(nuevoId) ? null : nuevoId;
    linea.busquedaProducto = this.nombreProducto(p);
    linea.menuProductoAbierto = false;
    linea.indiceProductoActivo = 0;
    this.alElegirProducto(linea);
  }

  limpiarProducto(linea: LineaForm): void {
    linea.idProducto = null;
    linea.busquedaProducto = '';
    linea.avisoFlotante = '';
    linea.menuProductoAbierto = true;
    linea.indiceProductoActivo = 0;
  }

  cerrarMenuProductoConRetraso(linea: LineaForm): void {
    setTimeout(() => {
      linea.menuProductoAbierto = false;
    }, 150);
  }

  // ---------------------------------------------------------- exportar

  private encabezadosExport(): string[] {
    return ['N° compra', 'Fecha', 'Proveedor', 'Tipo de documento', 'N° de documento', 'Total (S/)', 'Estado', 'Registró'];
  }

  private filasExport(): (string | number)[][] {
    return this.comprasFiltradas().map(c => [
      c.numero, (c.fecCompra ?? '').substring(0, 10), c.proveedor, c.tipoDoc, c.numDoc ?? '',
      Number(c.totTotal ?? 0).toFixed(2), c.estado, c.usuario ?? ''
    ]);
  }

  private textoFiltros(): string {
    const partes: string[] = [];
    if (this.filtroEstado() !== 'TODOS') partes.push(`Estado: ${this.filtroEstado()}`);
    if (this.filtroProveedor()) partes.push(`Proveedor: ${this.filtroProveedor()}`);
    if (this.filtroTipoDoc()) partes.push(`Documento: ${this.filtroTipoDoc()}`);
    if (this.filtroUsuario()) partes.push(`Registró: ${this.filtroUsuario()}`);
    if (this.desde()) partes.push(`Desde: ${this.desde()}`);
    if (this.hasta()) partes.push(`Hasta: ${this.hasta()}`);
    if (this.termino().trim()) partes.push(`Búsqueda: ${this.termino().trim()}`);
    return partes.length ? partes.join(' · ') : 'Sin filtros';
  }

  exportarExcel(): void {
    descargarExcel('compras', this.encabezadosExport(), this.filasExport());
  }

  exportarPdf(): void {
    const r = this.resumenFiltrado();
    const sub = `${this.textoFiltros()} — ${r.cantidad} compras; confirmadas: ${r.confirmadas}, total S/ ${r.totalConfirmado.toFixed(2)}`;
    if (!imprimirPdf('Compras', sub, this.encabezadosExport(), this.filasExport())) {
      this.notificacion.mostrar('El navegador bloqueó la ventana. Permita las ventanas emergentes e intente de nuevo.', 'error');
    }
  }

  // ---------------------------------------------------------- nueva compra

  private crearLineaVacia(): LineaForm {
    return {
      idProducto: null,
      cantidad: 1,
      costoUnit: 0,
      busquedaProducto: '',
      menuProductoAbierto: false,
      indiceProductoActivo: 0,
      avisoFlotante: ''
    };
  }

  nuevaCompra(): void {
    this.detalle.set(null);
    this.idProveedor = null;
    this.busquedaProveedor = '';
    this.menuProveedorAbierto = false;
    this.indiceProveedorActivo = 0;
    this.fecCompra = this.hoy();
    this.tipoDoc = 'FACTURA';
    this.numDoc = '';
    this.compraService.siguienteFactura().subscribe({
      next: (r) => { if (this.mostrandoForm()) this.numDoc = r.numero; },
      error: () => { /* si no llega el número, se puede escribir a mano */ }
    });
    this.observacion = '';
    this.lineas = [this.crearLineaVacia()];
    this.mostrandoForm.set(true);
  }

  cancelarForm(): void {
    this.menuProveedorAbierto = false;
    this.mostrandoForm.set(false);
  }

  agregarLinea(): void {
    const lineaVacia = this.lineas.find(
      l => !l.idProducto && !l.busquedaProducto.trim()
    );
    if (lineaVacia) {
      this.mostrarAvisoEnLinea(
        lineaVacia,
        'Seleccione un producto en esta fila antes de agregar otra.'
      );
      return;
    }
    this.lineas.push(this.crearLineaVacia());
  }

  quitarLinea(i: number): void {
    this.lineas.splice(i, 1);
  }

  // Al elegir un producto se sugiere su último precio de compra
  alElegirProducto(linea: LineaForm): void {
    const p = this.productos().find(x => {
      const raw = x as any;
      const id = raw.idProducto ?? raw.id_producto;
      return Number(id) === Number(linea.idProducto);
    });
    if (p && !linea.costoUnit) {
      const raw = p as any;
      linea.costoUnit = Number(raw.precio_compra ?? raw.precioCompra) || 0;
    }
  }

  totalLinea(l: LineaForm): number {
    return this.redondear((Number(l.cantidad) || 0) * (Number(l.costoUnit) || 0));
  }

  // El costo escrito ya incluye IGV. El total es lo que se paga al proveedor.
  total(): number {
    return this.redondear(this.lineas.reduce((acc, l) => acc + this.totalLinea(l), 0));
  }

  subtotal(): number {
    return this.redondear(this.total() / (1 + IGV));
  }

  igv(): number {
    return this.redondear(this.total() - this.subtotal());
  }

  guardarBorrador(): void {
    if (this.guardando()) return;

    if (!this.idProveedor) {
      this.notificacion.mostrar('Seleccione un proveedor de la lista.', 'error');
      return;
    }
    if (!this.fecCompra) {
      this.notificacion.mostrar('Indique la fecha de la compra.', 'error');
      return;
    }
    if (this.lineas.length === 0) {
      this.notificacion.mostrar('Agregue al menos un producto.', 'error');
      return;
    }
    const ids = new Set<number>();
    for (const l of this.lineas) {
      if (!l.idProducto) {
        this.notificacion.mostrar('Seleccione el producto en todas las líneas.', 'error');
        return;
      }
      if (!(Number(l.cantidad) > 0)) {
        this.notificacion.mostrar('La cantidad debe ser mayor a 0.', 'error');
        return;
      }
      if (!(Number(l.costoUnit) > 0)) {
        this.notificacion.mostrar('El costo con IGV debe ser mayor a 0. Ese costo es el de la factura.', 'error');
        return;
      }
      if (ids.has(Number(l.idProducto))) {
        const lineaPrevia = this.lineas.find(
          prev => prev.idProducto !== null && Number(prev.idProducto) === Number(l.idProducto)
        );
        this.mostrarAvisoEnLinea(
          lineaPrevia ?? l,
          'Este producto ya está agregado aquí; sume la cantidad en esta fila.'
        );
        return;
      }
      ids.add(Number(l.idProducto));
    }

    const datos: CompraRequest = {
      idProveedor: Number(this.idProveedor),
      fecCompra: this.fecCompra,
      tipoDoc: this.tipoDoc.trim(),
      numDoc: this.numDoc.trim(),
      observacion: this.observacion.trim(),
      lineas: this.lineas.map(l => ({
        idProducto: Number(l.idProducto),
        cantidad: Number(l.cantidad),
        costoUnit: Number(l.costoUnit)
      }))
    };

    this.guardando.set(true);
    this.compraService
      .registrar(datos)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (creada) => {
          // Al guardar se confirma: el stock entra y el proveedor queda en el producto
          this.compraService
            .confirmar(creada.idCompra)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
              next: (confirmada) => {
                this.guardando.set(false);
                this.mostrandoForm.set(false);
                this.detalle.set(null);
                this.notificacion.mostrar(
                  `Compra ${confirmada.numero} confirmada. El stock entró y el proveedor quedó en el producto. El administrador del negocio ya puede poner el precio de venta.`,
                  'success'
                );
                this.cargarCompras();
              },
              error: (err: HttpErrorResponse) => {
                this.guardando.set(false);
                this.mostrandoForm.set(false);
                this.notificacion.mostrar(
                  extraerMensajeError(err, 'La compra quedó registrada, pero no se pudo confirmar. Ábrala en Ver detalle.'),
                  'error'
                );
                this.cargarCompras();
              }
            });
        },
        error: (err: HttpErrorResponse) => {
          this.guardando.set(false);
          this.notificacion.mostrar(extraerMensajeError(err, 'No se pudo guardar la compra.'), 'error');
        }
      });
  }

  // ---------------------------------------------------------- detalle / confirmar / anular

  verDetalle(c: CompraResumen): void {
    this.mostrandoForm.set(false);
    this.compraService
      .obtener(c.idCompra)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (d) => this.detalle.set(d),
        error: (err: HttpErrorResponse) =>
          this.notificacion.mostrar(extraerMensajeError(err, 'No se pudo abrir la compra.'), 'error')
      });
  }

  cerrarDetalle(): void {
    this.detalle.set(null);
  }

  confirmar(idCompra: number, numero: string): void {
    if (this.guardando()) return;
    const ok = window.confirm(
      `¿Confirmar la compra ${numero}?\n\nLa mercadería entrará al stock y se registrará en el Kardex. Esto no se puede deshacer.`
    );
    if (!ok) return;

    this.guardando.set(true);
    this.compraService
      .confirmar(idCompra)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (d) => {
          this.guardando.set(false);
          this.detalle.set(d);
          this.notificacion.mostrar(`Compra ${d.numero} confirmada. El stock y el Kardex ya se actualizaron.`, 'success');
          this.cargarCompras();
        },
        error: (err: HttpErrorResponse) => {
          this.guardando.set(false);
          this.notificacion.mostrar(extraerMensajeError(err, 'No se pudo confirmar la compra.'), 'error');
        }
      });
  }

  anular(idCompra: number, numero: string): void {
    if (this.guardando()) return;
    const ok = window.confirm(`¿Anular la compra ${numero}? Solo se anulan compras en borrador.`);
    if (!ok) return;

    this.guardando.set(true);
    this.compraService
      .anular(idCompra)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (d) => {
          this.guardando.set(false);
          this.detalle.set(d);
          this.notificacion.mostrar(`Compra ${d.numero} anulada.`, 'delete');
          this.cargarCompras();
        },
        error: (err: HttpErrorResponse) => {
          this.guardando.set(false);
          this.notificacion.mostrar(extraerMensajeError(err, 'No se pudo anular la compra.'), 'error');
        }
      });
  }

  claseEstado(estado: string): string {
    switch (estado) {
      case 'CONFIRMADA': return 'bg-success-subtle text-success border border-success-subtle';
      case 'ANULADA': return 'bg-danger-subtle text-danger border border-danger-subtle';
      default: return 'bg-warning-subtle text-warning-emphasis border border-warning-subtle';
    }
  }

  nombreProducto(p: Producto): string {
    return `${p.codigo} - ${p.nombre}`;
  }

  private redondear(n: number): number {
    return Math.round((n + Number.EPSILON) * 100) / 100;
  }

  private hoy(): string {
    const d = new Date();
    const mes = String(d.getMonth() + 1).padStart(2, '0');
    const dia = String(d.getDate()).padStart(2, '0');
    return `${d.getFullYear()}-${mes}-${dia}`;
  }
}