import { Entity, PrimaryGeneratedColumn, Column } from 'typeorm';

@Entity('carreras')
export class Carrera {
  @PrimaryGeneratedColumn()
  id: number;

  /** AGROPECUARIA | ALIMENTOS */
  @Column({ length: 30, unique: true })
  codigo: string;

  @Column({ length: 100 })
  nombre: string;

  @Column({ type: 'varchar', length: 150, nullable: true })
  facultad: string | null;

  @Column({ default: true })
  activo: boolean;
}
