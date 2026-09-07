import { Component, ChangeDetectionStrategy, OnInit, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import {
  WhatsappS, Grupo, DimensionDisponible, ValorDimension, FiltroAudiencia, PreviaGrupo
} from '../../services/whatsapp-s';
import { explicarError } from '../../services/ui';

/**
 * Constructor de grupos: emparejar gente contratada por finca, empresa usuaria,
 * oficina, cargo o lo que haga falta.
 *
 * <p>Un grupo guarda el CRITERIO, no la lista de personas. En una temporal la
 * plantilla cambia todas las semanas: una lista congelada acabaría escribiéndole a
 * gente retirada. La pantalla lo dice explícitamente porque es lo que hace que
 * "mándale esto otra vez a Santa María" signifique lo correcto seis meses después.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-wa-groups',
  imports: [CommonModule, FormsModule, MatIconModule, RouterLink],
  templateUrl: './groups.html',
  styleUrls: ['../../styles/whatsapp-common.css', './groups.css']
})
export class Groups implements OnInit {
  private api = inject(WhatsappS);

  readonly grupos = signal<Grupo[]>([]);
  readonly dimensiones = signal<DimensionDisponible[]>([]);
  readonly valores = signal<ValorDimension[]>([]);
  readonly previa = signal<PreviaGrupo | null>(null);

  readonly cargando = signal(true);
  readonly cargandoValores = signal(false);
  readonly calculando = signal(false);
  readonly guardando = signal(false);
  readonly error = signal<string | null>(null);

  readonly construyendo = signal(false);

  /** Selección en curso: clave de dimensión -> valores elegidos. */
  readonly seleccion = signal<Record<string, string[]>>({});
  dimensionActiva = '';
  soloActivos = true;
  nombreGrupo = '';
  descripcionGrupo = '';

  readonly hayFiltro = computed(() =>
    Object.values(this.seleccion()).some(v => v.length > 0));

  /** Resumen legible de lo elegido, para no tener que leer el JSON. */
  readonly resumenSeleccion = computed(() => {
    const etiquetas = new Map(this.dimensiones().map(d => [d.clave, d.etiqueta]));
    return Object.entries(this.seleccion())
      .filter(([, v]) => v.length > 0)
      .map(([clave, v]) => ({ etiqueta: etiquetas.get(clave) ?? clave, clave, valores: v }));
  });

  async ngOnInit(): Promise<void> {
    this.cargando.set(true);
    try {
      const [grupos, dimensiones] = await Promise.all([this.api.grupos(), this.api.dimensiones()]);
      this.grupos.set(grupos);
      this.dimensiones.set(dimensiones);
    } catch (err) {
      this.error.set(explicarError(err));
    } finally {
      this.cargando.set(false);
    }
  }

  private filtroActual(): FiltroAudiencia {
    const dims: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(this.seleccion())) if (v.length) dims[k] = v;
    return { dimensiones: dims, solo_contrato_activo: this.soloActivos };
  }

  /**
   * Carga los valores de la dimensión elegida acotados por lo ya seleccionado.
   *
   * Encadenar así es lo que hace usable el constructor: tras elegir una empresa
   * usuaria, la lista de fincas son las de esa empresa y no las 300 del universo.
   */
  async elegirDimension(): Promise<void> {
    this.valores.set([]);
    if (!this.dimensionActiva) return;
    this.cargandoValores.set(true);
    this.error.set(null);
    try {
      // Se excluye la propia dimensión del filtro: si no, al volver a ella solo
      // saldrían los valores ya elegidos y no se podría añadir otro.
      const dims: Record<string, string[]> = {};
      for (const [k, v] of Object.entries(this.seleccion())) {
        if (v.length && k !== this.dimensionActiva) dims[k] = v;
      }
      this.valores.set(await this.api.valoresDe(this.dimensionActiva,
        { dimensiones: dims, solo_contrato_activo: this.soloActivos }));
    } catch (err) {
      this.error.set(explicarError(err));
    } finally {
      this.cargandoValores.set(false);
    }
  }

  estaElegido(valor: string): boolean {
    return (this.seleccion()[this.dimensionActiva] ?? []).includes(valor);
  }

  alternar(valor: string): void {
    const actual = { ...this.seleccion() };
    const lista = [...(actual[this.dimensionActiva] ?? [])];
    const i = lista.indexOf(valor);
    if (i >= 0) lista.splice(i, 1); else lista.push(valor);
    actual[this.dimensionActiva] = lista;
    this.seleccion.set(actual);
    this.previa.set(null);   // la previa deja de ser válida
  }

  quitarDimension(clave: string): void {
    const actual = { ...this.seleccion() };
    delete actual[clave];
    this.seleccion.set(actual);
    this.previa.set(null);
  }

  async previsualizar(): Promise<void> {
    this.calculando.set(true);
    this.error.set(null);
    try {
      this.previa.set(await this.api.previsualizar(this.filtroActual()));
    } catch (err) {
      this.error.set(explicarError(err));
      this.previa.set(null);
    } finally {
      this.calculando.set(false);
    }
  }

  async guardar(): Promise<void> {
    if (!this.nombreGrupo.trim()) { this.error.set('Ponle un nombre al grupo.'); return; }
    this.guardando.set(true);
    this.error.set(null);
    try {
      await this.api.crearGrupo({
        nombre: this.nombreGrupo.trim(),
        descripcion: this.descripcionGrupo.trim() || undefined,
        filtro: this.filtroActual()
      });
      this.grupos.set(await this.api.grupos());
      this.reiniciar();
    } catch (err) {
      this.error.set(explicarError(err));
    } finally {
      this.guardando.set(false);
    }
  }

  async borrar(g: Grupo): Promise<void> {
    if (!confirm(`¿Borrar el grupo "${g.nombre}"? Las campañas ya enviadas no se tocan.`)) return;
    try {
      await this.api.borrarGrupo(g.id);
      this.grupos.set(await this.api.grupos());
    } catch (err) { this.error.set(explicarError(err)); }
  }

  async recontar(g: Grupo): Promise<void> {
    this.calculando.set(true);
    try {
      this.previa.set(await this.api.previsualizarGrupo(g.id));
      this.grupos.set(await this.api.grupos());
    } catch (err) {
      this.error.set(explicarError(err));
    } finally {
      this.calculando.set(false);
    }
  }

  reiniciar(): void {
    this.seleccion.set({});
    this.previa.set(null);
    this.dimensionActiva = '';
    this.valores.set([]);
    this.nombreGrupo = '';
    this.descripcionGrupo = '';
    this.construyendo.set(false);
  }

  etiquetaDimension(clave: string): string {
    return this.dimensiones().find(d => d.clave === clave)?.etiqueta ?? clave;
  }
}
