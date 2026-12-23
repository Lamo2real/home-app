/**
 * The rooms' texture and furniture files (docs/MATERIALS.md). Written by scripts/pack-room-assets.mjs: do not edit.
 * Each name carries its content's hash: the live site keeps /assets/ for a year.
 */
export const SURFACE_FILES = {
  oak_herringbone: {
    size: 1.8,
    mean: '#9a7b5e',
    large: {
      color: 'oak_herringbone-color.f4a81280.webp',
      normal: 'oak_herringbone-normal.4a95e138.webp',
      orm: 'oak_herringbone-orm.4bd569c6.webp'
    },
    small: {
      color: 'oak_herringbone-color-s.743bd3ca.webp',
      normal: 'oak_herringbone-normal-s.2b565744.webp',
      orm: 'oak_herringbone-orm.4bd569c6.webp'
    }
  },
  oak_plank: {
    size: 1.7,
    mean: '#a5876a',
    large: {
      color: 'oak_plank-color.b44d608e.webp',
      normal: 'oak_plank-normal.abe967fa.webp',
      orm: 'oak_plank-orm.ec8fbecd.webp'
    },
    small: {
      color: 'oak_plank-color-s.4c5ecf83.webp',
      normal: 'oak_plank-normal-s.af49ab5c.webp',
      orm: 'oak_plank-orm.ec8fbecd.webp'
    }
  },
  tile_wall: {
    size: 1,
    mean: '#ecebe8',
    large: {
      color: 'tile_wall-color.ee7ab9bc.webp',
      normal: 'tile_wall-normal.8170df79.webp',
      orm: 'tile_wall-orm.f47e1105.webp'
    },
    small: {
      color: 'tile_wall-color-s.dc2f1313.webp',
      normal: 'tile_wall-normal-s.60d22b90.webp',
      orm: 'tile_wall-orm.f47e1105.webp'
    }
  },
  tile_floor: {
    size: 2,
    mean: '#c9c0b2',
    large: {
      color: 'tile_floor-color.f2db5962.webp',
      normal: 'tile_floor-normal.ac7f5a4a.webp',
      orm: 'tile_floor-orm.7a2cf776.webp'
    },
    small: {
      color: 'tile_floor-color-s.ffe50bc0.webp',
      normal: 'tile_floor-normal-s.4c78862f.webp',
      orm: 'tile_floor-orm.7a2cf776.webp'
    }
  },
  wall_paint: {
    size: 3,
    mean: '#ffffff',
    large: {
      normal: 'wall_paint-normal.9f67ee67.webp'
    },
    small: {
      normal: 'wall_paint-normal-s.6548598e.webp'
    }
  },
  rug_wool: {
    size: 1.7,
    mean: '#cecece',
    tint: 0.62,
    large: {
      color: 'rug_wool-color.bbab9f4a.webp',
      normal: 'rug_wool-normal.2ce95483.webp'
    },
    small: {
      color: 'rug_wool-color-s.cf5bf51b.webp',
      normal: 'rug_wool-normal-s.34624618.webp'
    }
  },
  fabric_linen: {
    size: 0.4,
    mean: '#cbcbcb',
    tint: 0.6,
    large: {
      color: 'fabric_linen-color.eef56f3b.webp',
      normal: 'fabric_linen-normal.527d3adf.webp'
    },
    small: {
      color: 'fabric_linen-color-s.89a59c30.webp',
      normal: 'fabric_linen-normal-s.011edbe2.webp'
    }
  },
  fabric_weave: {
    size: 0.4,
    mean: '#b3b3b3',
    tint: 0.45,
    large: {
      color: 'fabric_weave-color.424fb97a.webp',
      normal: 'fabric_weave-normal.a6ff7b52.webp'
    },
    small: {
      color: 'fabric_weave-color-s.445cb3c3.webp',
      normal: 'fabric_weave-normal-s.c04b729a.webp'
    }
  },
  leather: {
    size: 0.4,
    mean: '#cbcbcb',
    tint: 0.6,
    large: {
      color: 'leather-color.971f7328.webp',
      normal: 'leather-normal.e08db723.webp'
    },
    small: {
      color: 'leather-color-s.02d97628.webp',
      normal: 'leather-normal-s.7fdb56c3.webp'
    }
  },
  oak_veneer: {
    size: 1.83,
    mean: '#a58460',
    large: {
      color: 'oak_veneer-color.adae5bb9.webp',
      normal: 'oak_veneer-normal.f55ae567.webp',
      orm: 'oak_veneer-orm.dc407c5d.webp'
    },
    small: {
      color: 'oak_veneer-color-s.08aedea7.webp',
      normal: 'oak_veneer-normal-s.86423b53.webp',
      orm: 'oak_veneer-orm.dc407c5d.webp'
    }
  },
  walnut_veneer: {
    size: 1.8,
    mean: '#8b6a51',
    large: {
      color: 'walnut_veneer-color.88f8e95a.webp',
      normal: 'walnut_veneer-normal.91e6b937.webp',
      orm: 'walnut_veneer-orm.b07c94cf.webp'
    },
    small: {
      color: 'walnut_veneer-color-s.b088d6ea.webp',
      normal: 'walnut_veneer-normal-s.e8d74719.webp',
      orm: 'walnut_veneer-orm.b07c94cf.webp'
    }
  },
  metal_brushed: {
    size: 0.5,
    mean: '#e7e7e7',
    tint: 0.8,
    large: {
      color: 'metal_brushed-color.71b6f112.webp',
      orm: 'metal_brushed-orm.0eca1a02.webp'
    },
    small: {
      color: 'metal_brushed-color-s.4d959da6.webp',
      orm: 'metal_brushed-orm.0eca1a02.webp'
    }
  },
  marble: {
    size: 1.5,
    mean: '#dcdbd8',
    large: {
      color: 'marble-color.3972b371.webp',
      orm: 'marble-orm.7e25ff51.webp'
    },
    small: {
      color: 'marble-color-s.ef16a955.webp',
      orm: 'marble-orm.7e25ff51.webp'
    }
  }
} as const;

export const PIECE_FILES = {
  sofa: {
    file: 'sofa.100ef619.bin',
    size: [
      2.3,
      0.8,
      0.95 ],
    mats: {
      fabric: {
        rough: 0.95,
        metal: 0,
        color: [
          'sofa-fabric-color.7a02bd17.webp',
          'sofa-fabric-color-s.d90f9e6b.webp' ],
        normal: [
          'sofa-fabric-normal.bb47923f.webp',
          'sofa-fabric-normal-s.927f0795.webp' ]
      },
      paint: {
        rough: 0.5,
        metal: 0
      }
    }
  },
  sofa_small: {
    file: 'sofa_small.40b621a7.bin',
    size: [
      1.7,
      0.8,
      0.95 ],
    mats: {
      fabric: {
        rough: 0.95,
        metal: 0,
        color: [
          'sofa-fabric-color.7a02bd17.webp',
          'sofa-fabric-color-s.d90f9e6b.webp' ],
        normal: [
          'sofa-fabric-normal.bb47923f.webp',
          'sofa-fabric-normal-s.927f0795.webp' ]
      },
      paint: {
        rough: 0.5,
        metal: 0
      }
    }
  },
  bed: {
    file: 'bed.f9d4d52c.bin',
    size: [
      1.94,
      0.55,
      2.25 ],
    mats: {
      wool: {
        rough: 0.95,
        metal: 0,
        color: [
          'bed-wool-color.76d7aca6.webp',
          'bed-wool-color-s.8da1ceb5.webp' ],
        normal: [
          'bed-wool-normal.26a66314.webp',
          'bed-wool-normal-s.37caf3f2.webp' ]
      },
      linen: {
        rough: 0.92,
        metal: 0,
        normal: [
          'sofa-fabric-normal.bb47923f.webp',
          'sofa-fabric-normal-s.927f0795.webp' ]
      },
      throw: {
        rough: 1,
        metal: 0,
        color: [
          'bed-throw-color.04073353.webp',
          'bed-throw-color-s.0b3114dc.webp' ],
        normal: [
          'bed-throw-normal.0e568647.webp',
          'bed-throw-normal-s.a50f78c9.webp' ],
        two: true
      },
      paint: {
        rough: 0.5,
        metal: 0
      }
    }
  },
  armchair: {
    file: 'armchair.5bb90bbc.bin',
    size: [
      0.82,
      1.023,
      0.987 ],
    mats: {
      legs: {
        rough: 1,
        metal: 1,
        color: [
          'armchair-legs-color.7509f9f8.webp',
          'armchair-legs-color-s.4690416d.webp' ],
        normal: [
          'armchair-legs-normal.b571c9db.webp',
          'armchair-legs-normal-s.bb1e358a.webp' ],
        orm: [
          'armchair-legs-orm.23748ea7.webp',
          'armchair-legs-orm-s.8de0ed89.webp' ],
        ao: true
      },
      pillow: {
        rough: 1,
        metal: 1,
        color: [
          'armchair-pillow-color.ea9ab2b4.webp',
          'armchair-pillow-color-s.513b23b1.webp' ],
        normal: [
          'armchair-pillow-normal.579c3fbb.webp',
          'armchair-pillow-normal-s.cc8dd032.webp' ],
        orm: [
          'armchair-pillow-orm.7d72998b.webp',
          'armchair-pillow-orm-s.4489de45.webp' ],
        ao: true
      }
    }
  },
  coffee_table: {
    file: 'coffee_table.eb71524e.bin',
    size: [
      1.201,
      0.389,
      0.6 ],
    mats: {
      main: {
        rough: 1,
        metal: 0,
        color: [
          'coffee_table-color.86fb7ec1.webp',
          'coffee_table-color-s.06e954df.webp' ],
        normal: [
          'coffee_table-normal.dcfeb927.webp',
          'coffee_table-normal-s.4d208aa1.webp' ],
        orm: [
          'coffee_table-orm.9f576357.webp',
          'coffee_table-orm-s.ec2529ee.webp' ]
      }
    }
  },
  coffee_table_round: {
    file: 'coffee_table_round.d7c3cada.bin',
    size: [
      1.301,
      0.491,
      1.301 ],
    mats: {
      main: {
        rough: 1,
        metal: 1,
        color: [
          'coffee_table_round-color.c9283008.webp',
          'coffee_table_round-color-s.4b2a1ec1.webp' ],
        normal: [
          'coffee_table_round-normal.245a4b8d.webp',
          'coffee_table_round-normal-s.0d66d5bf.webp' ],
        orm: [
          'coffee_table_round-orm.4a8a1a08.webp',
          'coffee_table_round-orm-s.ba7781c6.webp' ],
        ao: true
      }
    }
  },
  tv_console: {
    file: 'tv_console.a6b12b7a.bin',
    size: [
      2.44,
      0.68,
      0.52 ],
    mats: {
      main: {
        rough: 1,
        metal: 0,
        color: [
          'tv_console-color.de53592b.webp',
          'tv_console-color-s.866d3b91.webp' ],
        normal: [
          'tv_console-normal.5282b6a6.webp',
          'tv_console-normal-s.9b43e147.webp' ],
        orm: [
          'tv_console-orm.6e0bea86.webp',
          'tv_console-orm-s.668c869a.webp' ],
        ao: true
      }
    }
  },
  chair: {
    file: 'chair.547922cb.bin',
    size: [
      0.432,
      0.956,
      0.54 ],
    mats: {
      main: {
        rough: 1,
        metal: 1,
        color: [
          'chair-color.6954481f.webp',
          'chair-color-s.d1b41515.webp' ],
        normal: [
          'chair-normal.0f73a9b0.webp',
          'chair-normal-s.ed7051d4.webp' ],
        orm: [
          'chair-orm.e3154883.webp',
          'chair-orm-s.b682a4d2.webp' ],
        ao: true
      }
    }
  },
  nightstand: {
    file: 'nightstand.2ce06c83.bin',
    size: [
      0.549,
      0.551,
      0.449 ],
    mats: {
      main: {
        rough: 1,
        metal: 1,
        color: [
          'nightstand-color.5015b576.webp',
          'nightstand-color-s.1740c14d.webp' ],
        normal: [
          'nightstand-normal.6f3144b3.webp',
          'nightstand-normal-s.33059be2.webp' ],
        orm: [
          'nightstand-orm.e51dfcca.webp',
          'nightstand-orm-s.26e57b78.webp' ],
        ao: true
      }
    }
  },
  plant: {
    file: 'plant.74b151ba.bin',
    size: [
      0.587,
      1.35,
      0.634 ],
    mats: {
      pot: {
        rough: 1,
        metal: 0,
        color: [
          'plant-pot-color.f83cd2e7.webp',
          'plant-pot-color-s.13131fe6.webp' ],
        normal: [
          'plant-pot-normal.62477bd2.webp',
          'plant-pot-normal-s.ba299a09.webp' ],
        orm: [
          'plant-pot-orm.dbe4dbc7.webp',
          'plant-pot-orm-s.8ae264f2.webp' ]
      },
      leaves: {
        rough: 1,
        metal: 0,
        color: [
          'plant-leaves-color.a12f86bc.webp',
          'plant-leaves-color-s.a2e41468.webp' ],
        normal: [
          'plant-leaves-normal.e55787eb.webp',
          'plant-leaves-normal-s.8be6ad52.webp' ],
        orm: [
          'plant-leaves-orm.0bb9cd87.webp',
          'plant-leaves-orm-s.a6f3fef8.webp' ],
        two: true
      }
    }
  },
  plant_low: {
    file: 'plant_low.ac786dc8.bin',
    size: [
      0.673,
      0.71,
      0.589 ],
    mats: {
      pot: {
        rough: 1,
        metal: 0,
        color: [
          'plant_low-pot-color.9ae14868.webp',
          'plant_low-pot-color-s.671a3527.webp' ],
        normal: [
          'plant_low-pot-normal.dd6b4eb6.webp',
          'plant_low-pot-normal-s.726feedb.webp' ],
        orm: [
          'plant_low-pot-orm.f68a0a99.webp',
          'plant_low-pot-orm-s.6deec3c4.webp' ],
        ao: true
      },
      leaves: {
        rough: 1,
        metal: 0,
        color: [
          'plant_low-leaves-color.b2ddbb10.webp',
          'plant_low-leaves-color-s.f8e6b87a.webp' ],
        normal: [
          'plant_low-leaves-normal.3baca182.webp',
          'plant_low-leaves-normal-s.30e8d42f.webp' ],
        orm: [
          'plant_low-leaves-orm.feeec08a.webp',
          'plant_low-leaves-orm-s.7e710a41.webp' ],
        ao: true,
        two: true,
        cut: 0.4
      }
    }
  },
  fridge: {
    file: 'fridge.088f25d2.bin',
    size: [
      0.6,
      1.95,
      0.656 ],
    mats: {
      paint: {
        rough: 0.32,
        metal: 0
      }
    }
  },
  bathtub: {
    file: 'bathtub.2c4c4eea.bin',
    size: [
      1.7,
      0.56,
      0.75 ],
    mats: {
      paint: {
        rough: 0.14,
        metal: 0
      },
      metal: {
        rough: 0.12,
        metal: 1
      }
    }
  },
  sink: {
    file: 'sink.7148717d.bin',
    size: [
      0.6,
      0.85,
      0.45 ],
    mats: {
      paint: {
        rough: 0.22,
        metal: 0
      },
      metal: {
        rough: 0.12,
        metal: 1
      }
    }
  },
  toilet: {
    file: 'toilet.955ece76.bin',
    size: [
      0.376,
      0.42,
      0.627 ],
    mats: {
      paint: {
        rough: 0.16,
        metal: 0
      },
      metal: {
        rough: 0.12,
        metal: 1
      }
    }
  },
  washing_machine: {
    file: 'washing_machine.897807d9.bin',
    size: [
      0.596,
      0.85,
      0.618 ],
    mats: {
      paint: {
        rough: 0.3,
        metal: 0
      },
      metal: {
        rough: 0.14,
        metal: 1
      }
    }
  },
  vase_a: {
    file: 'vase_a.6852da55.bin',
    size: [
      0.204,
      0.4,
      0.204 ],
    mats: {
      main: {
        rough: 1,
        metal: 1,
        color: [
          'vase_a-color.30a689a7.webp',
          'vase_a-color-s.4b28463b.webp' ],
        normal: [
          'vase_a-normal.c9e9ca0d.webp',
          'vase_a-normal-s.9d73436d.webp' ],
        orm: [
          'vase_a-orm.031f4a5e.webp',
          'vase_a-orm-s.1c489f82.webp' ],
        ao: true
      }
    }
  },
  vase_b: {
    file: 'vase_b.ebad2519.bin',
    size: [
      0.218,
      0.309,
      0.218 ],
    mats: {
      main: {
        rough: 1,
        metal: 0,
        color: [
          'vase_b-color.70fc9aa7.webp',
          'vase_b-color-s.f749dd41.webp' ],
        normal: [
          'vase_b-normal.6675c227.webp',
          'vase_b-normal-s.601b7824.webp' ],
        orm: [
          'vase_b-orm.8378bd10.webp',
          'vase_b-orm-s.b31613a2.webp' ]
      }
    }
  },
  bowl: {
    file: 'bowl.b6ca266c.bin',
    size: [
      0.313,
      0.094,
      0.309 ],
    mats: {
      main: {
        rough: 1,
        metal: 0,
        color: [
          'bowl-color.c6a687de.webp',
          'bowl-color-s.175b9b55.webp' ],
        normal: [
          'bowl-normal.440c969e.webp',
          'bowl-normal-s.aed92f70.webp' ],
        orm: [
          'bowl-orm.741061bb.webp',
          'bowl-orm-s.2111b6c4.webp' ],
        ao: true
      }
    }
  },
  plant_small: {
    file: 'plant_small.93ff511f.bin',
    size: [
      0.168,
      0.267,
      0.185 ],
    mats: {
      main: {
        rough: 1,
        metal: 0,
        color: [
          'plant_small-color.1f3f1115.webp',
          'plant_small-color-s.5b88efe0.webp' ],
        normal: [
          'plant_small-normal.db89abb2.webp',
          'plant_small-normal-s.a6abd66e.webp' ],
        orm: [
          'plant_small-orm.1f4e8a38.webp',
          'plant_small-orm-s.0a982855.webp' ],
        ao: true,
        two: true
      }
    }
  }
} as const;
