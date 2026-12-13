import { supabase } from './supabase';
import { NOT_CONFIGURED } from './catalog';

const isSupabaseConfigured = !!supabase;

export type VehicleAssignment = {
  id: string;
  vehicle_id: string;
  driver_id: string;
  vehicle_model: string;
  plate_number: string;
  color: string | null;
  full_name: string;
  license_number: string;
  assigned_at: string;
  unassigned_at: string | null;
  hours_assigned: number;
  notes: string | null;
};

export type DriverAssignment = {
  id: string;
  vehicle_id: string;
  vehicle_model: string;
  plate_number: string;
  color: string | null;
  assigned_at: string;
  hours_assigned: number;
};

export type VehicleCurrentDriver = {
  id: string;
  driver_id: string;
  full_name: string;
  license_number: string | null;
  assigned_at: string;
  hours_assigned: number;
};

// Assigner un chauffeur à un véhicule
export async function assignDriverToVehicle(
  vehicleId: string,
  driverId: string,
  notes?: string
): Promise<string> {
  if (!isSupabaseConfigured) throw new Error(NOT_CONFIGURED);

  const { data, error } = await supabase.rpc('assign_driver_to_vehicle', {
    p_vehicle_id: vehicleId,
    p_driver_id: driverId,
    p_notes: notes,
  });

  if (error) throw new Error(error.message || 'Impossible d\'assigner le chauffeur.');
  return data as string;
}

// Désassigner un chauffeur
export async function unassignDriverFromVehicle(
  assignmentId: string,
  notes?: string
): Promise<void> {
  if (!isSupabaseConfigured) throw new Error(NOT_CONFIGURED);

  const { error } = await supabase.rpc('unassign_driver_from_vehicle', {
    p_assignment_id: assignmentId,
    p_notes: notes,
  });

  if (error) throw new Error('Impossible de désassigner le chauffeur.');
}

// Récupérer l'assignation active du chauffeur
export async function getDriverAssignment(driverId: string): Promise<DriverAssignment | null> {
  if (!isSupabaseConfigured) throw new Error(NOT_CONFIGURED);

  const { data, error } = await supabase.rpc('get_driver_assignment', {
    p_driver_id: driverId,
  });

  if (error) throw new Error('Impossible de récupérer l\'assignation.');
  return ((data as DriverAssignment[]) || [])[0] || null;
}

// Récupérer le chauffeur actuel d'un véhicule
export async function getVehicleDriver(vehicleId: string): Promise<VehicleCurrentDriver | null> {
  if (!isSupabaseConfigured) throw new Error(NOT_CONFIGURED);

  const { data, error } = await supabase.rpc('get_vehicle_assignment', {
    p_vehicle_id: vehicleId,
  });

  if (error) throw new Error('Impossible de récupérer le chauffeur.');
  return ((data as VehicleCurrentDriver[]) || [])[0] || null;
}

// Lister les assignations (historique)
export async function listAssignments(
  vehicleId?: string,
  driverId?: string,
  limit: number = 50
): Promise<VehicleAssignment[]> {
  if (!isSupabaseConfigured) throw new Error(NOT_CONFIGURED);

  const { data, error } = await supabase.rpc('list_vehicle_assignments', {
    p_vehicle_id: vehicleId,
    p_driver_id: driverId,
    p_limit: limit,
  });

  if (error) throw new Error('Impossible de récupérer les assignations.');
  return (data as VehicleAssignment[]) || [];
}
