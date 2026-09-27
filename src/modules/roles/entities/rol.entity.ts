import { Entity, PrimaryGeneratedColumn, Column } from 'typeorm';

@Entity('roles')
export class Rol {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'nombre_rol', unique: true, length: 50, nullable: false })
  nombre_rol: string;
}
