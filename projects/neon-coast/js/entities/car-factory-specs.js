/* Referências de fábrica por modelo convertido. Unidades SI, salvo os nomes
   de campos com unidade explícita. Campos ausentes não foram confirmados. */
'use strict';
const CAR_FACTORY_SPECS = {
  br_supergt: {
    version: 'Ferrari F430 Coupé F1 · 2004', power: 360400, torque: 465, mass: 1450,
    maxKmh: 315, zeroTo100: 4, gears: 6, drive: 'rear', redline: 8500, frontWeight: .43,
    frontDiscMm: 330, rearDiscMm: 330, fuelLPer100Km: 18.3, launchForce: 16000, launchGrip: 1.07,
    source: 'https://mitorosso.com/f-430/'
  },
  br_elegy: {
    version: 'BMW M4 Coupé F82 M DCT · 2014', power: 317000, torque: 550, mass: 1537,
    maxKmh: 250, zeroTo100: 4.1, gears: 7, drive: 'rear', redline: 7600, launchForce: 20000, launchGrip: 1.778,
    ratios: [4.806, 2.593, 1.701, 1.277, 1, .844, .671], finalDrive: 3.462,
    fuelLPer100Km: 8.3,
    source: 'https://www.press.bmwgroup.com/greece/article/attachment/T0179822EL/265657#page=25'
  },
  br_stretch: {
    version: 'Porsche 911 Carrera Coupé 992 PDK · 2019', power: 283000, torque: 450, mass: 1505,
    maxKmh: 293, zeroTo100: 4.2, gears: 8, drive: 'rear', redline: 7500, launchForce: 20000, launchGrip: 1.145,
    ratios: [4.89, 3.17, 2.15, 1.56, 1.18, .94, .76, .61], finalDrive: 3.12,
    fuelLPer100Km: 9, frontDiscMm: 330, rearDiscMm: 330,
    source: 'https://newsroom.porsche.com/dam/jcr%3A5f3af6f6-7e71-41c1-85ed-51f215261b42/PAG_911Carrera_EN.pdf'
  },
  br_sabre: {
    version: 'Volkswagen Golf GTI Performance Mk7.5 DSG · 2019', power: 180000, torque: 370,
    maxKmh: 248, zeroTo100: 6.2, gears: 7, drive: 'front', fuelLPer100Km: 6.3, launchForce: 8127,
    source: 'https://www.volkswagen-newsroom.com/en/up-gti-polo-gti-golf-gti-performance-2396/golf-gti-performance-245-ps-icon-for-the-ages-2427'
  },
  br_virgo: {
    version: 'Fiat 500 Sport 1.4 16V manual · Brasil', power: 73500, torque: 131.4,
    maxKmh: 182, zeroTo100: 10.5, gears: 6, drive: 'front', launchForce: 3985,
    source: 'https://www.media.stellantis.com/em-en/fiat/press/the-fiat-500-in-brazil',
    performanceSource: 'https://www.media.stellantis.com/br-pt/fiat/press/fiat-no-25-salao-internacional-do-automovel'
  },
  br_caddy: {
    version: 'Fiat Uno Vivace 1.0 Evo Flex · 2013, etanol', power: 55162, torque: 97.1, drive: 'front',
    source: 'https://www.media.stellantis.com/br-en/fiat/press/new-fiat-uno-new-everything',
    versionSource: 'https://www.media.stellantis.com/br-pt/fiat/press/sucesso-de-vendas-o-novo-uno-traz-novidades-em-sua-linha-2013'
  },
  br_emperor: {
    version: 'Fiat Punto Essence 1.6 E.torQ · 2011, etanol', power: 86053, torque: 164.8, drive: 'front',
    source: 'https://www.media.stellantis.com/br-pt/fiat/press/fiat-punto-2011-1277838000-1277845200'
  },
  br_willard: {
    version: 'Hyundai HB20 Diamond 1.0 TGDI AT · 2021/2022', power: 88260, torque: 171.6,
    maxKmh: 190, zeroTo100: 10.7, gears: 6, drive: 'front', launchForce: 9017,
    source: 'https://www.hyundai.com.br/content/dam/hmb/cat%C3%A1logos/catalogo_HB20_Diamond_digital.pdf#page=11'
  },
  br_journey: {
    version: 'Toyota Hilux 2.4 D-4D 4x4 6AT · 8ª geração, Reino Unido', power: 110000, torque: 400,
    maxKmh: 170, zeroTo100: 12.8, gears: 6, drive: 'all', launchForce: 5135,
    source: 'https://media.toyota.co.uk/new-toyota-hilux/'
  },
  br_admiral: {
    version: 'Audi A7 Sportback 3.0 TFSI quattro S tronic · 2011', power: 220000,
    gears: 7, drive: 'all', fuelLPer100Km: 8.2,
    source: 'https://www.audi.com/content/dam/gbp2/downloads/report/interim-reports/2011/en/2011_audi_interim_financial_report.pdf#page=30'
  },
  br_vincent: {
    version: 'Volkswagen Jetta 2.0 TSI DSG · 2011', power: 147000, torque: 280,
    maxKmh: 236, zeroTo100: 7.5, gears: 6, drive: 'front', fuelLPer100Km: 6.9, launchForce: 8121,
    source: 'https://www.volkswagen-newsroom.com/en/international-driving-presentation-of-the-new-jetta-2292/the-new-jetta-powertrain-and-running-gear-technology-2321'
  },
  br_mrwhoop: {
    version: 'Fiat Toro Ranch 2.0 Turbodiesel AT9 4x4', power: 125035, torque: 350, mass: 1930,
    maxKmh: 193, zeroTo100: 11.6, gears: 9, drive: 'all', launchForce: 5405,
    ratios: [4.7, 2.84, 1.91, 1.38, 1, .81, .7, .58, .48], finalDrive: 3.136,
    frontDiscMm: 305, rearDrumMm: 295, cityKmpl: 10.4, highwayKmpl: 12.7,
    source: 'https://www.media.stellantis.com/br-pt/download-model-document/283'
  },
  br_bullet: {
    version: 'Ford Mustang GT Fastback 5.0 manual · 2015 EUA', power: 324379, torque: 542.3, mass: 1680.6,
    gears: 6, drive: 'rear', ratios: [3.657, 2.430, 1.686, 1.315, 1, .651], finalDrive: 3.31,
    source: 'https://media.ford.com/content/dam/fordmedia/North%20America/US/2015_Specs/2015_Mustang_Specs.pdf'
  },
  br_pizzaboy: {
    version: 'Honda Pop 110i · 2019', power: 5810, torque: 8.83, dryMass: 87, gears: 4, drive: 'rear',
    ratios: [2.615, 1.555, 1.136, .916], finalDrive: 4.058 * 2.428,
    source: 'https://www.honda.com.br/pos-venda/sites/customer_service_motos/files/manuais/MP%20POP%20110i%20%282019%29%20D2203-MAN-1194_WEB.pdf'
  },
  br_pcj600: {
    version: 'Honda CBR1000RR SC77 · 2017, Japão', power: 141000, torque: 114, mass: 196, gears: 6, drive: 'rear',
    ratios: [2.285, 1.777, 1.5, 1.333, 1.214, 1.137], finalDrive: 1.717 * 2.687,
    fuelLPer100Km: 100 / 17.7, powerRpm: 13000,
    source: 'https://global.honda/jp/news/2017/2170316-cbr1000rr.html'
  }
};
if (typeof module === 'object' && module.exports) module.exports = CAR_FACTORY_SPECS;
