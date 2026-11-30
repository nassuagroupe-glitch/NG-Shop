import { useEffect, useState } from 'react';
import { supabase } from './supabase.js';

export const MAINTENANCE_STATUSES = ['Nouvelle', 'Confirmée', 'En cours', 'Terminée', 'Annulée'];

export async function createMaintenanceRequest({ service, price, interType, slot, equipment, symptoms, customer, paymentMethod }) {
  const { data, error } = await supabase.rpc('create_maintenance_request', {
    p_service: service,
    p_price: price,
    p_inter_type: interType,
    p_slot: slot,
    p_equipment: equipment,
    p_symptoms: symptoms,
    p_customer: customer,
    p_payment_method: paymentMethod
  });
  if (error) throw error;
  return data;
}

export function useMaintenanceList() {
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const { data } = await supabase.from('maintenance_requests').select('*').order('created_at', { ascending: false }).limit(200);
      if (cancelled) return;
      setRequests(data || []);
      setLoading(false);
    };
    load();
    const channel = supabase
      .channel('maintenance-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'maintenance_requests' }, load)
      .subscribe();
    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, []);

  return { requests, loading };
}

export function updateMaintenanceStatus(id, status) {
  return supabase.from('maintenance_requests').update({ status }).eq('id', id);
}
