import { Entity, PrimaryGeneratedColumn, Column } from 'typeorm';

@Entity('permisos')
export class Permiso {
  @PrimaryGeneratedColumn()
  id: number;

  /** Ej: POST_COSECHA, AGRO_LOTES */
  @Column({ length: 50, unique: true })
  codigo: string;

  /** Módulo del sistema al que pertenece (una tesis por módulo). */
  @Column({ length: 50 })
  modulo: string;

  @Column({ length: 100 })
  nombre: string;

  @Column({ type: 'text', nullable: true })
  descripcion: string | null;
}
