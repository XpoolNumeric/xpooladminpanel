import xpoolCar from './xpool-car.webp';
import xpoolBike from './xpool-bike.webp';
import xpoolAuto from './xpool-auto.webp';

/**
 * Normalize raw vehicle labels/types ('Car / Cab', 'SUV', 'Bike', '3-Wheeler Auto', etc.)
 * into one of the three canonical XPOOL vehicle categories: 'car' | 'bike' | 'auto'.
 */
export function normalizeVehicleAssetType(rawType) {
    const val = String(rawType || '').trim().toLowerCase();
    if (!val) return 'car';
    if (val.includes('bike') || val.includes('motor') || val.includes('scoot') || val === '2w') {
        return 'bike';
    }
    if (val.includes('auto') || val.includes('rickshaw') || val.includes('3-wheel') || val.includes('3w')) {
        return 'auto';
    }
    return 'car';
}

export const VEHICLE_ASSETS = {
    car: {
        src: xpoolCar,
        label: 'XPOOL Car',
        alt: 'XPOOL white sedan car with golden-yellow accents',
    },
    bike: {
        src: xpoolBike,
        label: 'XPOOL Bike',
        alt: 'XPOOL white, black and golden-yellow motorcycle',
    },
    auto: {
        src: xpoolAuto,
        label: 'XPOOL Auto',
        alt: 'XPOOL yellow and black passenger auto-rickshaw',
    },
};

export function getVehicleAsset(rawType) {
    const key = normalizeVehicleAssetType(rawType);
    return VEHICLE_ASSETS[key] || VEHICLE_ASSETS.car;
}

export { xpoolCar, xpoolBike, xpoolAuto };

export default VEHICLE_ASSETS;
