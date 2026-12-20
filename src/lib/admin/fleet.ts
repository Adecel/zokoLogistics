import { supabase } from '../supabase';
import { errorMessage } from './use-load';

// 1 chauffeur = 1 véhicule: the manager assigns one vehicle to each Zoko driver.
// Drivers without a vehicle and active vehicles without a driver are flagged.

export type PairingIssue = {
  kind: 'driver_without_vehicle' | 'vehicle_without_driver';
  id: string; // driver profile_id or vehicle id
  label: string;
  detail: string;
  model_id: string | null;
};

export async function fetchPairingIssues(): Promise<PairingIssue[]> {
  const { data, error } = await supabase.rpc('fleet_pairing_issues');
  if (error) throw new Error(errorMessage(error, 'Impossible de charger les affectations.'));
  return data as PairingIssue[];
}

export async function assignVehicle(driverId: string, vehicleId: string) {
  const { error } = await supabase.rpc('manager_assign_vehicle', { p_driver_id: driverId, p_vehicle_id: vehicleId });
  if (error) throw new Error(errorMessage(error, 'Attribution non enregistrée.'));
}

export async function unassignVehicle(driverId: string) {
  const { error } = await supabase.rpc('manager_unassign_vehicle', { p_driver_id: driverId });
  if (error) throw new Error(errorMessage(error, 'Modification non enregistrée.'));
}

// « Rendre inactif »: the vehicle is out of service, never offered nor flagged
export async function setVehicleInactive(vehicleId: string) {
  const { error } = await supabase.from('vehicles').update({ status: 'out_of_service' }).eq('id', vehicleId);
  if (error) throw new Error(errorMessage(error, 'Modification non enregistrée.'));
}
